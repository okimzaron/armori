//! The link to Xenith, the app with the Home page and the island. It runs on the same PC, or not at all.
//!
//! Xenith listens, and Armori connects to it. The port and the key are in bridge.json in Xenith's own folder, and the key
//! is new after every start of Xenith. The other side, with all the messages, is src-tauri/src/bridge.rs in Xenith.
//!
//! Xenith can only ask for what `Do` lists: the player, the volume, the EQ and the playlists.

use std::error::Error;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, watch};
use tokio::time::{sleep, timeout};
use tokio_tungstenite::client_async_with_config;
use tokio_tungstenite::tungstenite::{protocol::WebSocketConfig, Message};

const VERSION: u32 = 1;
const LOOK_AGAIN: Duration = Duration::from_secs(5);
const ANSWER_WAIT: Duration = Duration::from_secs(4);
const BIGGEST_MESSAGE: usize = 64 * 1024;

/// Everything Xenith can ask for.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "action", content = "value", rename_all = "camelCase")]
enum Do {
    Play,
    Pause,
    Toggle,
    Next,
    Prev,
    /// Seconds into the song.
    Seek(f64),
    /// 0 to 1.
    Volume(f64),
    /// One of five bands, in dB.
    Eq { band: u8, db: f64 },
    EqReset,
    PlayPlaylist(String),
}

impl Do {
    fn makes_sense(&self) -> bool {
        match self {
            Self::Seek(seconds) => *seconds >= 0.0,
            Self::Volume(volume) => (0.0..=1.0).contains(volume),
            Self::Eq { band, db } => *band < 5 && (-12.0..=12.0).contains(db),
            Self::PlayPlaylist(name) => name.chars().count() <= 100,
            _ => true,
        }
    }
}

/// What Xenith writes to bridge.json.
#[derive(Deserialize)]
struct Door {
    v: u32,
    port: u16,
    key: String,
}

fn find_door(folder: &Path) -> Option<Door> {
    let text = std::fs::read_to_string(folder.join("bridge.json")).ok()?;
    serde_json::from_str(&text).ok().filter(|door: &Door| door.v == VERSION)
}

/// What our page has to say to Xenith.
pub struct Xenith {
    state: watch::Sender<Option<String>>,
    done: mpsc::UnboundedSender<String>,
}

/// Our page tells what is playing. The last state is kept for the moment Xenith opens.
#[tauri::command]
pub fn tell_xenith(xenith: State<Xenith>, state: Value) {
    let message = json!({ "t": "state", "state": state }).to_string();
    if message.len() <= BIGGEST_MESSAGE {
        xenith.state.send_replace(Some(message));
    }
}

/// Our page did what Xenith asked for, or could not do it.
#[tauri::command]
pub fn answer_xenith(xenith: State<Xenith>, id: u64, error: Option<String>) {
    let _ = xenith.done.send(done(id, error.as_deref()));
}

fn done(id: u64, error: Option<&str>) -> String {
    json!({ "t": "done", "id": id, "error": error }).to_string()
}

/// Looks for Xenith as long as Armori is open. Without a folder it never looks.
pub fn start(app: &AppHandle, folder: Option<PathBuf>) {
    let (state, mut states) = watch::channel(None);
    let (done, mut dones) = mpsc::unbounded_channel();
    app.manage(Xenith { state, done });
    let Some(folder) = folder else { return };
    let page = app.clone();
    tauri::async_runtime::spawn(async move {
        let version = page.package_info().version.to_string();
        let act = |order: Value| drop(page.emit_to(crate::SHELL, "xenith-do", order));
        loop {
            if let Some(door) = find_door(&folder) {
                // It ends when Xenith closes. An old bridge.json, from before Xenith closed, ends it at once.
                let _ = talk(&door, &version, &mut states, &mut dones, &act).await;
            }
            sleep(LOOK_AGAIN).await;
        }
    });
}

async fn talk(
    door: &Door,
    version: &str,
    states: &mut watch::Receiver<Option<String>>,
    dones: &mut mpsc::UnboundedReceiver<String>,
    act: &(impl Fn(Value) + Sync),
) -> Result<(), Box<dyn Error + Send + Sync>> {
    let connect = async {
        let stream = TcpStream::connect((Ipv4Addr::LOCALHOST, door.port)).await?;
        let limits = WebSocketConfig::default().max_message_size(Some(BIGGEST_MESSAGE)).max_frame_size(Some(BIGGEST_MESSAGE));
        let address = format!("ws://127.0.0.1:{}/v1/live", door.port);
        let (mut socket, _) = client_async_with_config(address, stream, Some(limits)).await?;
        let hello = json!({ "t": "hello", "v": VERSION, "app": "armori", "version": version, "key": door.key });
        socket.send(Message::text(hello.to_string())).await?;
        match socket.next().await {
            Some(Ok(Message::Text(text))) if kind(&text) == "welcome" => Ok::<_, Box<dyn Error + Send + Sync>>(socket),
            _ => Err("Xenith did not let us in".into()),
        }
    };
    let mut socket = timeout(ANSWER_WAIT, connect).await??;
    while dones.try_recv().is_ok() {} // answers to a Xenith that is gone
    states.mark_changed(); // the new one knows nothing yet
    loop {
        tokio::select! {
            changed = states.changed() => {
                changed?;
                let state = states.borrow_and_update().clone();
                if let Some(state) = state {
                    socket.send(Message::text(state)).await?;
                }
            }
            Some(done) = dones.recv() => socket.send(Message::text(done)).await?,
            message = socket.next() => match message {
                Some(Ok(Message::Text(text))) => if let Some(answer) = hear(&text, act) {
                    socket.send(Message::text(answer)).await?;
                },
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                _ => return Ok(()),
            },
        }
    }
}

fn kind(text: &str) -> String {
    let message: Value = serde_json::from_str(text).unwrap_or_default();
    message["t"].as_str().unwrap_or_default().into()
}

/// Passes an order on to our page. An order that we do not know gets an answer right away.
fn hear(text: &str, act: &impl Fn(Value)) -> Option<String> {
    if kind(text) != "do" {
        return None;
    }
    let message: Value = serde_json::from_str(text).ok()?;
    let id = message["id"].as_u64()?;
    match serde_json::from_value::<Do>(message) {
        Ok(order) if order.makes_sense() => {
            let mut order = serde_json::to_value(order).ok()?;
            order["id"] = id.into();
            act(order);
            None
        }
        _ => Some(done(id, Some("This Armori can't do that."))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use tokio::net::TcpListener;
    use tokio_tungstenite::accept_async;

    #[test]
    fn only_known_orders_reach_the_page() {
        let seen = Mutex::new(Vec::new());
        let act = |order: Value| seen.lock().unwrap().push(order.to_string());
        let good = [
            r#"{"t":"do","id":1,"action":"play"}"#,
            r#"{"t":"do","id":2,"action":"eq","value":{"band":4,"db":-3.5}}"#,
            r#"{"t":"do","id":3,"action":"playPlaylist","value":"Rain"}"#,
        ];
        for text in good {
            assert_eq!(hear(text, &act), None, "{text}");
        }
        let expected = [
            r#"{"action":"play","id":1}"#,
            r#"{"action":"eq","id":2,"value":{"band":4,"db":-3.5}}"#,
            r#"{"action":"playPlaylist","id":3,"value":"Rain"}"#,
        ];
        assert_eq!(*seen.lock().unwrap(), expected);
        for wrong in [
            r#"{"t":"do","id":4,"action":"download","value":"https://x.y"}"#,
            r#"{"t":"do","id":4,"action":"volume","value":7}"#,
            r#"{"t":"do","id":4,"action":"eq","value":{"band":5,"db":0}}"#,
            r#"{"t":"do","id":4,"action":"seek","value":-1}"#,
            r#"{"t":"do","id":4,"action":"seek"}"#,
        ] {
            assert!(hear(wrong, &act).is_some_and(|answer| answer.contains("can't do that")), "{wrong}");
        }
        for noise in ["", "[]", "{}", r#"{"t":"do","action":"play"}"#, r#"{"t":"quit"}"#] {
            assert_eq!(hear(noise, &act), None, "{noise}");
        }
        assert_eq!(seen.lock().unwrap().len(), 3);
    }

    #[test]
    fn a_missing_or_broken_door_is_no_door() {
        let folder = tempfile::tempdir().unwrap();
        assert!(find_door(folder.path()).is_none());
        for (text, good) in [("{", false), (r#"{"v":2,"port":1,"key":"a"}"#, false), (r#"{"v":1,"port":1,"key":"a"}"#, true)] {
            std::fs::write(folder.path().join("bridge.json"), text).unwrap();
            assert_eq!(find_door(folder.path()).is_some(), good, "{text}");
        }
    }

    #[test]
    fn talks_to_xenith() {
        tauri::async_runtime::block_on(async {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let door = Door { v: VERSION, port: listener.local_addr().unwrap().port(), key: "the key".into() };
            let (state, mut states) = watch::channel(Some(r#"{"t":"state","state":{"title":"Rain"}}"#.to_string()));
            let (answers, mut dones) = mpsc::unbounded_channel();
            answers.send(done(9, None)).unwrap(); // for a Xenith that is gone
            let act = |order: Value| drop(answers.send(done(order["id"].as_u64().unwrap(), None)));

            let xenith = async {
                let (stream, _) = listener.accept().await.unwrap();
                let mut socket = accept_async(stream).await.unwrap();
                let mut said = Vec::new();
                said.push(socket.next().await.unwrap().unwrap().into_text().unwrap().to_string());
                socket.send(Message::text(r#"{"t":"welcome","v":1}"#)).await.unwrap();
                said.push(socket.next().await.unwrap().unwrap().into_text().unwrap().to_string());
                socket.send(Message::text(r#"{"t":"do","id":1,"action":"next"}"#)).await.unwrap();
                said.push(socket.next().await.unwrap().unwrap().into_text().unwrap().to_string());
                state.send_replace(Some("newer".into()));
                said.push(socket.next().await.unwrap().unwrap().into_text().unwrap().to_string());
                socket.close(None).await.unwrap();
                said
            };
            let (end, said) = tokio::join!(talk(&door, "1.2.3", &mut states, &mut dones, &act), xenith);
            assert!(end.is_ok(), "{end:?}");
            let hello: Value = serde_json::from_str(&said[0]).unwrap();
            assert_eq!(hello, json!({ "t": "hello", "v": 1, "app": "armori", "version": "1.2.3", "key": "the key" }));
            assert_eq!(said[1..], [r#"{"t":"state","state":{"title":"Rain"}}"#.to_string(), done(1, None), "newer".into()]);
        });
    }
}
