//! 固定 W2 轨迹。计时使用本机单调时钟，不用离屏步数推定屏幕帧率。
use super::{State, emit, meter::seconds};
use rune::{TextEdit, Tx};
use rune_conversation::replay::Page;
use serde_json::{Value, json};
use std::{
    cell::RefCell,
    fs::File,
    io::{BufRead, BufReader, Lines},
    iter::Enumerate,
    path::Path,
    rc::Rc,
    time::{Duration, Instant},
};

const PERIOD: u64 = 1_000_000;
const UPDATES: u64 = 1800;
type Frames = Enumerate<Lines<BufReader<File>>>;

#[derive(Default)]
pub(super) struct History {
    frames: Option<Frames>,
    motion: Option<Motion>,
    pub(super) offset: Option<f32>,
    pub(super) typed: Option<String>,
    pub(super) selecting: bool,
}

enum Motion {
    Scroll(Instant, f64),
    Append(Instant),
}

impl History {
    fn read(&mut self, path: &Path) -> Page {
        let mut frames = BufReader::new(File::open(path).expect("打开 W2"))
            .lines()
            .enumerate();
        let mut page = Page::default();
        for _ in 0..101 {
            assert!(page.advance(&mut frames).expect("解析 W2 开头"));
        }
        assert_eq!((page.rows.len(), page.frame), (10000, 101));
        self.frames = Some(frames);
        page
    }
}

fn observe(tx: &mut Tx) {
    tx.read_scroll_offset("stream", |s: &mut State, pos, tx| {
        s.live.history.offset = pos.map(|item| item.offset[1]);
        tx.live_only();
    });
}

pub(super) fn command(s: &mut State, tx: &mut Tx, msg: &Value) {
    let h = &mut s.live.history;
    let tag = s.live.tag;
    match msg["op"].as_str().unwrap() {
        "history" => {
            *h = History::default();
            let page = h.read(Path::new(msg["file"].as_str().unwrap()));
            s.page = Some(Rc::new(RefCell::new(page)));
            s.far = false;
            s.query = TextEdit::default();
            s.draft = TextEdit::default();
            s.read_only = false;
            s.show_approval = false;
            tx.scroll_to_bottom_instant("stream");
        }
        "discard" => {
            *h = History::default();
            s.page = None;
            s.far = false;
            s.query = TextEdit::default();
            s.draft = TextEdit::default();
        }
        "locate" => {
            h.selecting = msg["select"] == true;
            let query = msg["text"].as_str().unwrap();
            s.query = TextEdit::new(query);
            let page = s.page.as_ref().unwrap().borrow();
            let index = page.search(query).next().expect("没有找到目标消息");
            tx.scroll_center_in_instant("stream", page.rows[index].id.clone());
            observe(tx);
        }
        "inventory" => {
            tx.read_anchors("rows", 64, move |s: &mut State, anchors, tx| {
                let rows: Vec<_> = anchors
                    .into_iter()
                    .map(|a| json!([a.key, a.local_offset]))
                    .collect();
                emit(json!({"kind":"inventory","window":s.live.key,"tag":tag,
                    "frame":s.page.as_ref().unwrap().borrow().frame,
                    "resources":s.live.resources.counts(),"rows":rows}));
                tx.live_only();
            });
        }
        "typing" => {
            h.typed = msg["text"].as_str().map(str::to_string);
            s.draft = TextEdit::default();
            tx.focus("editor", false);
        }
        "bottom" => {
            h.selecting = false;
            tx.scroll_to_bottom_instant("stream");
        }
        "scroll" => {
            let start = Instant::now();
            let duration = msg["seconds"].as_f64().unwrap_or(62.0);
            h.motion = Some(Motion::Scroll(start, duration));
            emit(
                json!({"kind":"motion","phase":"scroll","t":seconds(start),"tag":tag,"window":s.live.key}),
            );
            tx.wake_at(0.0);
        }
        "stream" => {
            let start = Instant::now();
            h.motion = Some(Motion::Append(start));
            emit(
                json!({"kind":"motion","phase":"stream","t":seconds(start),"tag":tag,"window":s.live.key}),
            );
            tx.wake_at(0.0);
        }
        _ => unreachable!(),
    }
}

/// 追加和滚动各自单测。延迟时按真实时钟补收已到达的输入，原样记录实际呈现间隔。
pub(super) fn tick(s: &mut State, tx: &mut Tx) -> bool {
    let h = &mut s.live.history;
    match h.motion {
        None => false,
        Some(Motion::Scroll(start, duration)) => {
            let elapsed = start.elapsed().as_secs_f64();
            if elapsed < duration {
                tx.scroll_to_instant("stream", 0.0, (12000. + elapsed * 960.) as f32);
                observe(tx);
                tx.wake_at(0.0);
            } else {
                h.motion = None;
                emit(
                    json!({"kind":"report","window":s.live.key,"phase":"scroll","tag":s.live.tag,
                    "t":seconds(Instant::now()),"elapsed":elapsed}),
                );
            }
            true
        }
        Some(Motion::Append(start)) => {
            let mut page = s.page.as_ref().unwrap().borrow_mut();
            let frames = h.frames.as_mut().unwrap();
            let elapsed = start.elapsed().as_micros() as u64;
            let previous = page.frame;
            while page.frame < UPDATES + 101 && (page.frame - 100) * PERIOD / 30 <= elapsed {
                assert!(page.advance(frames).expect("丢失 W2 更新"));
            }
            if page.frame == UPDATES + 101 {
                let body = &page.rows.last().unwrap().text;
                assert!(body.contains("修订0900") && !body.contains("片段0900"));
                h.motion = None;
                emit(
                    json!({"kind":"report","window":s.live.key,"phase":"stream","tag":s.live.tag,"t":seconds(Instant::now()),
                    "elapsed":start.elapsed().as_secs_f64(),"frames":page.frame,"bytes":body.len(),"far":s.far}),
                );
            } else {
                let due = (page.frame - 100) * PERIOD / 30;
                tx.wake_after(Duration::from_micros(due.saturating_sub(elapsed)));
            }
            page.frame != previous
        }
    }
}
