use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use omp_protocol::{
    BlockStatus, RenderBlock, RenderBlockCategory, TurnProjection, WorkerConnectionState,
};
use rune::{BackdropBlur, Cursor, El, GrowthSpec, ScrollSpec, Tx, VirtualFill, col, el, icon, row, spacer, text};
use rune_kit::{Kit, Markdown, MarkdownStyle, ScrollBar, ScrollBarStyle};

use super::OmpAppShell;
use super::approval_card::build_error_notice;
use super::tokens::{ShellIcons, ShellTokens};

pub fn category_badge(cat: RenderBlockCategory) -> &'static str {
    match cat {
        RenderBlockCategory::MarkdownText => "回复",
        RenderBlockCategory::Thinking => "思考",
        RenderBlockCategory::FileRead => "读取",
        RenderBlockCategory::FileEdit => "修改",
        RenderBlockCategory::ShellExec => "命令",
        RenderBlockCategory::WebAndSearch => "检索",
        RenderBlockCategory::AgentAndPlan => "代理",
        RenderBlockCategory::MemoryAndMeta => "记忆",
    }
}

fn status_label(status: BlockStatus) -> &'static str {
    match status {
        BlockStatus::Streaming => "流式",
        BlockStatus::Done => "完成",
        BlockStatus::Error => "错误",
        BlockStatus::AwaitingApproval => "待确认",
    }
}

pub(super) fn markdown(tok: &ShellTokens, kit: &Kit, md: Markdown) -> El {
    let block = if tok.landscape.scene().is_none() {
        md.build(kit)
    } else {
        md.render(&MarkdownStyle::from_kit(kit).strong_color(tok.accent).inline_code_text(tok.secondary_accent))
    };
    // Keep Markdown's selectable spans in the transcript group, across turn boundaries.
    block.selection_group(false)
}

pub(super) fn selectable_text(kit: &Kit, body: &str) -> El {
    text(body.to_owned()).selectable(true).selection_color(kit.selection())
}

pub(super) fn user_bubble(tok: &ShellTokens) -> El {
    let bubble = col().max_w(580.0).min_w(0.0).px(17.0).py(11.0).radius(21.0)
        .fill(tok.user_bubble).border(1.0, tok.line).box_shadow(tok.bubble_shadow());
    if tok.landscape.scene().is_some() && tok.user_bubble.a < 1.0 {
        bubble.backdrop_blur(BackdropBlur::new(12.0))
    } else { bubble }
}

fn render_block(
    s: &OmpAppShell,
    tok: &ShellTokens,
    icons: &ShellIcons,
    kit: &Kit,
    block: &RenderBlock,
    body_override: Option<&str>,
    thinking_collapsed: bool,
) -> El {
    let body = body_override.unwrap_or(block.summary.as_str());
    if block.segment_id.starts_with("mention-") {
        return s.mention_row(tok, block);
    }
    match block.category {
        RenderBlockCategory::MarkdownText => {
            let content = if body.is_empty() { "…" } else { body };
            col()
                .key(format!("blk-{}", block.block_id))
                .w_full()
                .min_w(0.0)
                .child(s.document(tok,&format!("md-{}",block.block_id),content,block.status==BlockStatus::Streaming))
        }
        RenderBlockCategory::Thinking => {
            let chev = if thinking_collapsed { icons.chevron_right.as_ref() } else { icons.chevron_down.as_ref() };
            let chev_el = chev
                .map(|ic| icon(ic, 13.0).color(tok.muted))
                .unwrap_or_else(|| text(if thinking_collapsed { ">" } else { "v" }).font(tok.small_style()).color(tok.muted));
            let status_txt = match block.status {
                BlockStatus::Streaming => "思考中…",
                BlockStatus::Error => "已中断",
                _ => "完成",
            };
            let kbd_badge = el()
                .px(5.0).py(2.0).radius(4.0).fill(tok.control).border(1.0, tok.border)
                .child(text("Ctrl+T").font(tok.mono_small_style()).color(tok.ink));
            let block_id = block.block_id.clone();
            let head = row()
                .key(format!("thinking-toggle-{}", block.block_id))
                .role("button")
                .label(format!("思考过程 {status_txt} Ctrl+T"))
                .expanded(!thinking_collapsed).press_on_return().focus_ring(1.5,0.,tok.glass_focus)
                .focusable(true).cursor(Cursor::Pointer).min_h(34.0).px(6.0).gap(7.0).radius(6.0).items_center()
                .hover_fill(tok.hover).press_fill(tok.picked)
                .on_press(move |s: &mut OmpAppShell| s.toggle_thinking_block(&block_id))
                .child(chev_el)
                .child(text("思考过程").font(tok.body_style()).color(tok.secondary))
                .child(text(status_txt).font(tok.small_style()).color(tok.muted))
                .child(kbd_badge);
            let mut card = col().key(format!("blk-{}", block.block_id)).w_full().items_start().child(head);
            if !thinking_collapsed && !body.is_empty() {
                card = card.child(
                    col()
                        .key(format!("thinking-body-{}", block.block_id))
                        .w_full().min_w(0.0).pl(20.0).pt(2.0).pb(6.0)
                        .child(selectable_text(kit, body).font(tok.label_style()).color(tok.secondary).w_full().min_w(0.0).wrap()),
                );
            }
            card
        }
        _ => {
            let badge = category_badge(block.category);
            let hidden = s.rich.folded.contains(&block.block_id) && !s.revealing(&block.block_id);
            let id = block.block_id.clone();
            let status_color = match block.status {
                BlockStatus::Error => tok.err,
                BlockStatus::AwaitingApproval => tok.warn,
                BlockStatus::Streaming => tok.accent,
                BlockStatus::Done => tok.ok,
            };
            let mut box_el = col()
                .key(format!("blk-{}", block.block_id)).w_full().min_w(0.0).px(12.0).py(8.0).gap(4.0).radius(10.0)
                .fill(tok.control).border(1.0, tok.border)
                .child(
                    row().w_full().min_w(0.).min_h(25.).gap(8.).items_center().role("button")
                        .key(format!("tool-toggle-{id}")).focusable(true).press_on_return()
                        .label(format!("[{badge}] {} {}",block.title,status_label(block.status)))
                        .expanded(!hidden).focus_ring(1.5,0.,tok.glass_focus).hover_fill(tok.hover)
                        .cursor(Cursor::Pointer).on_press(move|s:&mut OmpAppShell|{
                            if !s.rich.folded.remove(&id){s.rich.folded.insert(id.clone());}
                            s.turn_version=s.turn_version.wrapping_add(1);
                        })
                        .child(
                            icon(
                                if hidden { &rune_kit::glyphs::CHEVRON_RIGHT } else { &rune_kit::glyphs::CHEVRON_DOWN },
                                14.,
                            )
                            .color(tok.secondary),
                        )
                        .child(text(format!("[{badge}]")).font(tok.small_style()).color(tok.accent).shrink_by(0.0))
                        .child(text(block.title.clone()).font(tok.small_style()).color(tok.ink).min_w(0.0).shrink().truncate())
                        .child(spacer())
                        .child(text(status_label(block.status)).font(tok.small_style()).color(status_color).shrink_by(0.0)),
                );
            if !hidden && !body.is_empty() {
                let content = if body.contains('\u{1b}') {
                    super::rich::ansi(tok, body)
                } else if super::rich::is_diff(block.category, body) {
                    s.document(tok, &format!("edit-{}", block.block_id), &format!("~~~diff\n{body}\n~~~"), false)
                } else if super::rich::tool_markdown(block.category, body) {
                    s.document(tok, &format!("tool-{}", block.block_id), body, block.status == BlockStatus::Streaming)
                } else {
                    selectable_text(kit, body).font(tok.mono_style()).color(tok.secondary).w_full().min_w(0.).wrap()
                };
                box_el = box_el.child(content);
            }
            box_el
        }
    }
}

pub fn turn_row_key(turn: &TurnProjection) -> String {
    format!("turn-{}-{}", turn.turn_seq, turn.entry_id)
}

fn render_turn_row(
    s: &OmpAppShell,
    tok: &ShellTokens,
    icons: &ShellIcons,
    kit: &Kit,
    turn: &TurnProjection,
    block_bodies: &HashMap<String, String>,
    expanded_thinking: &HashSet<String>,
) -> El {
    let row_key = turn_row_key(turn);
    if turn.role == "user" {
        let mut bubble = user_bubble(tok).gap(6.);
        let photos: Vec<_> = turn.blocks.iter().filter(|b| b.segment_id.starts_with("image-")).collect();
        if photos.len() > 1 {
            bubble = bubble.w_full();
        }
        if !photos.is_empty() {
            bubble = bubble.child(s.gallery(tok, &photos, &turn.blocks))
        }
        let content = turn.preview_text.as_str();
        if !content.is_empty() && (photos.is_empty() || content != "图片") {
            let message = if super::rich::user_markdown(content) {
                s.document(tok, &format!("user-{}", turn.entry_id), content, false)
            } else {
                selectable_text(kit, content).font(tok.body_style()).color(tok.ink).min_w(0.).wrap()
            };
            bubble = bubble.child(message)
        }
        return row().key(row_key).w_full().py(7.).justify_end().child(bubble);
    }

    let mut assistant_col = col().key(row_key).w_full().py(6.0).gap(8.0);
    if turn.blocks.is_empty() {
        let preview = if turn.preview_text.is_empty() { "正在生成回复…" } else { turn.preview_text.as_str() };
        assistant_col = assistant_col.child(
            s.document(tok,&format!("md-preview-{}",turn.entry_id),preview,false),
        );
    } else {
        let mut blocks = turn.blocks.iter().peekable();
        while let Some(block) = blocks.next() {
            if block.segment_id.starts_with("image-") {
                let mut photos = vec![block];
                while let Some(next) = blocks.next_if(|b| b.segment_id.starts_with("image-")) {
                    photos.push(next)
                }
                assistant_col = assistant_col.child(s.gallery(tok, &photos, &turn.blocks));
                continue;
            }
            let body = block_bodies.get(&block.block_id).map(String::as_str);
            let thinking_collapsed = !expanded_thinking.contains(&block.block_id)&&!s.revealing(&block.block_id);
            assistant_col = assistant_col.child(render_block(
                s,tok, icons, kit, block, body, thinking_collapsed,
            ));
        }
    }
    assistant_col
}

pub struct TranscriptAreaInput<'a> {
    pub tok: &'a ShellTokens,
    pub icons: &'a ShellIcons,
    pub scroll_key: &'a str,
    pub rows_key: &'a str,
    pub turns: &'a [TurnProjection],
    pub turn_version: u64,
    pub is_streaming: bool,
    pub is_hydrating: bool,
    pub abort_requested: bool,
    pub far_from_bottom: bool,
    pub pending_user_prompt: Option<&'a str>,
    pub needs_reconcile: bool,
    pub disconnect_reason: Option<&'a str>,
    pub last_error: Option<&'a str>,
    pub can_retry: bool,
    pub connection: Option<El>,
}

pub fn build_transcript_area(inp: TranscriptAreaInput<'_>) -> El {
    let tok = inp.tok;
    let icons = inp.icons;
    let mut area = col().key("transcript-area").w_full().grow(1.0).min_h(0.0).items_center().gap(10.0);

    if let Some(err) = inp.last_error {
        area = area.child(col().key("transcript-error-wrap").w_full().px(16.0).pt(6.0).items_center().child(build_error_notice(tok, err)));
    }

    if inp.needs_reconcile || inp.disconnect_reason.is_some() {
        let reason = inp.disconnect_reason.unwrap_or("连接中断");
        area = area.child(
            col().key("transcript-disconnect-wrap").w_full().px(16.0).pt(6.0).items_center().child(
                row()
                    .key("disconnect-banner").w_full().max_w(736.0).px(14.0).py(10.0).radius(12.0)
                    .fill(tok.popover).border(1.0, tok.err).items_center().justify_between().gap(10.0)
                    .child(text(format!("工作进程已断开（{reason}）：需先核对本地 MTP 历史后才可继续发送")).font(tok.small_style()).color(tok.err).min_w(0.0).shrink().wrap())
                    .child(
                        row().key("reconnect-reconcile").role("button").label("核对历史并重连").focusable(true)
                            .shrink_by(0.0).px(12.0).py(6.0).radius(8.0).fill(tok.primary_button)
                            .hover_brightness(1.08).press_scale(0.97)
                            .on_press(|s: &mut OmpAppShell| s.reconcile_active_session())
                            .child(text("核对历史并重连").font(tok.small_style()).color(tok.cta_ink)),
                    ),
            ),
        );
    }

    let has_live_assistant = inp
        .turns
        .last()
        .is_some_and(|t| t.role != "user" && !t.blocks.is_empty() && t.entry_id == "live-tail");
    let show_waiting = inp.is_streaming && !has_live_assistant;
    let mut content = col()
        .key("transcript-content")
        .on_layout_tx(|s: &mut OmpAppShell, rect, tx| {
            // Only the landscape shader consumes the reading bounds.
            s.scenery.text_rect = rect;
            if s.landscape == super::LandscapeId::None {
                tx.live_only();
            }
        })
        .w_full().max_w(if tok.landscape.scene().is_some() { 800.0 } else { 736.0 }).min_w(0.0).pt(16.0).pb(20.0).selection_group(true)
        .child(
            col()
                .key(inp.rows_key.to_string())
                .w_full()
                .growth(GrowthSpec::default())
                .virtual_fill(VirtualFill::Eager)
                .virtual_rows_version((inp.turn_version, tok.landscape as u8, tok.dark, tok.user_bubble.a.to_bits()))
                .virtual_rows::<OmpAppShell>(
                    inp.turns.len(),
                    72.0,
                    |s, idx| Cow::Owned(turn_row_key(&s.active_turns()[idx])),
                    |s, idx| {
                        let t = s.tokens();
                        let kit = t.rune_kit();
                        let turn = &s.active_turns()[idx];
                        let row =
                            render_turn_row(s, &t, s.icons(), &kit, turn, s.block_bodies(), s.expanded_thinking());
                        s.highlight_row(&t, turn, row)
                    },
                ),
        );
    let kit = tok.rune_kit();
    if let Some(prompt_text) = inp.pending_user_prompt.filter(|s| !s.is_empty()) {
        content = content.child(
            row()
                .key("pending-user-bubble").w_full().py(7.0).justify_end()
                .child(
                    user_bubble(tok)
                        .child(selectable_text(&kit, prompt_text).font(tok.body_style()).color(tok.ink).min_w(0.0).wrap()),
                ),
        );
    }
    if let Some(line) = inp.connection {
        content = content.child(line)
    } else if show_waiting || inp.abort_requested {
        let wait_text = if inp.abort_requested {
            "正在中断生成…"
        } else if inp.is_hydrating {
            "正在唤醒会话…"
        } else {
            "正在等待模型响应…"
        };
        content = content.child(
            row()
                .key("stream-waiting").w_full().h(34.0).px(6.0).items_center()
                .child(text(wait_text).font(tok.body_style()).color(tok.muted)),
        );
    }
    if inp.can_retry {
        content = content.child(
            row().w_full().py(6.).child(
                super::widgets::action(tok, "retry-turn", "重试", false)
                    .help("重试上一轮 (F5 或 Alt+R)")
                    .on_press(OmpAppShell::retry_turn),
            ),
        );
    }
    let bar_style = ScrollBarStyle::from_kit(&kit)
        .inside().always_visible()
        .thumb(tok.border_strong.alpha(0.65)).thumb_hover(tok.secondary);
    let list = col()
        .key(inp.scroll_key.to_string())
        .w_full().grow(1.0).min_h(0.0).items_center()
        .scroll(ScrollSpec::stick_bottom())
        .on_scroll_offset_state(|s: &mut OmpAppShell, pos, tx| {
            s.scenery.scroll_y = pos.offset[1];
            tx.live_only();
        })
        .on_scroll_tail_gap_if(24.0, |s: &mut OmpAppShell, far| s.set_transcript_far_from_bottom(far))
        .child(col().key("transcript-inner").w_full().px(16.0).items_center().child(content))
        .scroll_bar_styled(bar_style);

    area = area.child(list);
    if inp.far_from_bottom {
        let jump_key = inp.scroll_key.to_string();
        let arrow = icons.arrow_down.as_ref()
            .map(|ic| icon(ic, 15.0).color(tok.secondary))
            .unwrap_or_else(|| text("↓").font(tok.small_style()).color(tok.secondary));
        area = area.child(
            row()
                .key("transcript-jump-bottom").role("button").label("回到底部").help("回到底部")
                .focusable(true).cursor(Cursor::Pointer).pin(None, None, Some(20.0), Some(14.0))
                .size(28.0, 28.0).center().radius(999.0).fill(tok.popover.alpha(0.86))
                .backdrop_blur(BackdropBlur::new(12.0)).border(1.0, tok.line).box_shadow(tok.subtle_shadow())
                .hover_fill(tok.control_hover).press_scale(0.94)
                .on_press(move |s: &mut OmpAppShell, tx: &mut Tx| {
                    s.set_transcript_far_from_bottom(false);
                    tx.scroll_to_bottom(jump_key.clone());
                })
                .child(arrow),
        );
    }
    area
}

pub fn record_turn_started(
    turns: &mut Vec<TurnProjection>,
    session_id: String,
    turn_seq: u32,
    entry_id: String,
    user_text: String,
    now_ms: i64,
) {
    if !turns
        .iter()
        .any(|t| t.entry_id == entry_id && t.turn_seq == turn_seq)
    {
        turns.push(TurnProjection {
            session_id,
            turn_seq,
            role: "user".into(),
            entry_id,
            preview_text: user_text,
            blocks: Vec::new(),
            updated_at_ms: now_ms,
        });
    }
}

pub fn record_block_updated(
    turns: &mut Vec<TurnProjection>,
    block_bodies: &mut HashMap<String, String>,
    expanded_thinking: &mut HashSet<String>,
    session_id: String,
    turn_seq: u32,
    block: RenderBlock,
    body_text: Option<String>,
    blob_bytes: Option<Vec<u8>>,
    now_ms: i64,
) {
    if let Some(body) = body_text {
        block_bodies.insert(block.block_id.clone(), body);
    } else if let Some(bytes) = blob_bytes {
        block_bodies.insert(
            block.block_id.clone(),
            String::from_utf8_lossy(&bytes).into_owned(),
        );
    }
    if let Some(turn) = turns
        .iter_mut()
        .find(|t| t.role != "user" && t.turn_seq == turn_seq)
    {
        if !block.entry_id.is_empty() && turn.entry_id != block.entry_id {
            let old_entry_id = std::mem::replace(&mut turn.entry_id, block.entry_id.clone());
            for b in &mut turn.blocks {
                if b.entry_id == old_entry_id {
                    let old_bid = b.block_id.clone();
                    b.entry_id = block.entry_id.clone();
                    b.block_id = format!("{}:{}", block.entry_id, b.segment_id);
                    if let Some(body) = block_bodies.remove(&old_bid) {
                        block_bodies.entry(b.block_id.clone()).or_insert(body);
                    }
                    if expanded_thinking.remove(&old_bid) {
                        expanded_thinking.insert(b.block_id.clone());
                    }
                }
            }
        }
        turn.upsert_block(block);
        turn.updated_at_ms = now_ms;
    } else {
        let mut turn = TurnProjection {
            session_id,
            turn_seq,
            role: "assistant".into(),
            entry_id: block.entry_id.clone(),
            preview_text: String::new(),
            blocks: Vec::new(),
            updated_at_ms: now_ms,
        };
        turn.upsert_block(block);
        turns.push(turn);
    }
}

pub fn apply_connection_state(
    state: WorkerConnectionState,
    is_streaming: &mut bool,
    needs_reconcile: &mut bool,
    disconnect_reason: &mut Option<String>,
    last_error: &mut Option<String>,
    clear_approval: &mut bool,
) {
    match state {
        WorkerConnectionState::Disconnected { reason } => {
            *is_streaming = false;
            *needs_reconcile = true;
            *disconnect_reason = Some(reason);
            *clear_approval = true;
        }
        WorkerConnectionState::Reconnected | WorkerConnectionState::Connected => {
            *needs_reconcile = false;
            *disconnect_reason = None;
        }
        WorkerConnectionState::Error { message } => {
            *is_streaming = false;
            *last_error = Some(message);
        }
    }
}
