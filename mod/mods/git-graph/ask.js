// "Ask AI" (props { role: "ask", info, lines }): type a question about the selected lines and it goes straight to a
// running agent, with where the lines are and the lines themselves. The agent can read the rest of the commit and file.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea } from "gpui-base";
import { props, closeOverlay, theme, agents, focused, exec, home, notify, settings } from "herdr";
import { composePrompt, lineRange, MAX_ASK_LINES, claudeDraft } from "./selection.js";
import { icon } from "./menu.js";

const STATUS = { working: "working", blocked: "needs you", idle: "idle", done: "done" };

export class Ask {
  init(cx) {
    const { lines } = props();
    this.agents = agents();
    // The agent in the space you are looking at comes first, then the one that changed most recently.
    const here = focused()?.space;
    this.agents.sort((a, b) => Number(b.space === here) - Number(a.space === here) || (b.since ?? 0) - (a.since ?? 0));
    this.pick = this.agents[0]?.address ?? null;
    this.q = TextareaState.new({ placeholder: "Ask a question about these lines…", rows: 5 });
    this.q.on("change", (_e, cx) => cx.notify());
    this.error = null; this.busy = false;
    this.handle = cx.focus_handle();
    this.q.focus();
    cx.timer.after(500, () => this.q.focus());
  }

  prompt() { const { info, lines } = props(); return composePrompt(info, lines, this.q.value() || "(no question yet)"); }

  copy(cx) {
    cx.write_to_clipboard(this.prompt());
    notify({ title: "Prompt copied", body: "Paste it into any agent.", level: "success", timeout: 2500 });
  }

  // `hc send` pastes the text into the agent's terminal and presses Enter; if the agent is busy or a person has an
  // unfinished draft there, it waits its turn, so nothing is typed over.
  ask(cx) {
    if (this.busy) return;
    const question = this.q.value().trim(), { info, lines, overlay } = props(), agent = this.agents.find((a) => a.address === this.pick);
    if (!question) { this.error = "Type a question first."; cx.notify(); return; }
    if (!agent) { this.error = "No agent is running. Copy the prompt and paste it into one."; cx.notify(); return; }
    this.busy = true; this.slow = false; this.error = null; this.agentName = agent.app ?? agent.program?.name ?? "the agent"; cx.notify();
    // A send that answers at once is the normal case. If it takes longer, the agent's input box holds text (yours): say so.
    cx.timer.after(2500, (cx) => { if (this.busy) { this.slow = true; cx.notify(); } });
    const message = composePrompt(info, lines, question);
    const hc = async (args) => {
      let r = null;
      for (const bin of [`${home()}/.local/bin/hc`, "hc"]) { r = await exec(bin, args).catch((e) => ({ code: 127, stdout: "", stderr: String(e?.message ?? e) })); if (r.code === 0) break; }
      return r;
    };
    const isClaude = /claude/i.test(`${agent.app ?? ""} ${agent.program?.name ?? ""}`);
    cx.spawn(async (cx) => {
      // Text you were typing in Claude Code's box must not travel with the question: stash it (Ctrl+S, which Claude
      // Code restores by itself after the next message), but only when there is some, as Ctrl+S on an empty box
      // would bring an old stash back instead.
      let stashed = false;
      if (isClaude) {
        const screen = await hc(["read", agent.address]);
        if (screen.code === 0 && claudeDraft(screen.stdout) && (await hc(["keys", agent.address, "ctrl+s"])).code === 0) {
          stashed = true; await exec("sleep", ["0.4"]).catch(() => {});
          // Still there? Then Ctrl+S is not "stash" for this Claude Code (keys can be rebound): send nothing rather than mix it in.
          const again = await hc(["read", agent.address]);
          if (again.code === 0 && claudeDraft(again.stdout)) { this.busy = false; this.error = "Couldn't set your unsent text in Claude Code aside, so nothing was sent. Clear its input box, or use Copy prompt."; cx.notify(); return; }
        }
      }
      const r = await hc(["send", agent.address, message]);
      if (r.code !== 0 && stashed) await hc(["keys", agent.address, "ctrl+s"]); // it failed: put the draft back
      this.busy = false;
      if (r.code === 0) { notify({ title: `Sent to ${agent.app ?? agent.program?.name ?? "the agent"}`, body: stashed ? "Your unsent text there comes back once it takes this." : `${agent.space_name} / ${agent.tab_name}`, level: "success", timeout: 3500 }); closeOverlay(overlay); }
      else { this.error = `Couldn't reach the agent: ${(r.stderr || r.stdout || `exit ${r.code}`).trim().split("\n").pop()}`; cx.notify(); }
    });
  }

  render() {
    const t = theme(), { info, lines } = props(), mono = settings().font_family ?? "JetBrains Mono", shown = lines.slice(0, 8);
    const button = (id, text, primary, fn) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(fn).child(text);
    const label = (text) => div().pt(12).pb(6).text_size(11.5).text_color(t.dim).child(text);
    return v_flex().id("git-graph-ask").track_focus(this.handle).size_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "enter" && (e.modifiers.platform || e.modifiers.control)) this.ask(cx);
        else return;
        cx.stop_propagation();
      })
      .child(h_flex().items_center().gap(8).child(svg(icon("sparkles")).size(16).flex_none().text_color(t.accent)).child(div().flex_1().text_size(15).font_semibold().child("Ask AI")).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().pt(4).text_size(11.5).text_color(t.muted).child(`${info.path}${info.side ? ` · ${info.side}` : ""} · ${lineRange(lines) || "selection"}${lines.length > MAX_ASK_LINES ? ` (first ${MAX_ASK_LINES} lines are sent)` : ""}`))
      .child(v_flex().mt(8).p(8).rounded(7).bg(t.background).border_1().border_color(t.border).font_family(mono).text_size(11).text_color(t.muted)
        .children(shown.map((l) => div().truncate().text_color(l.kind === "+" ? t.ansi2 : l.kind === "-" ? t.ansi1 : t.muted).child(`${l.kind === "+" ? "+" : l.kind === "-" ? "-" : " "}${l.text || " "}`)))
        .when(lines.length > shown.length, (e) => e.child(div().text_color(t.dim).child(`… and ${lines.length - shown.length} more lines`))))
      .child(label(this.agents.length > 1 ? "Send to" : "Sending to"))
      .child(v_flex().gap(4).children(this.agents.length === 0
        ? [div().text_color(t.ansi3).child("No agent is running in Herdr. You can still copy the prompt.")]
        : this.agents.slice(0, 6).map((a) => {
          const on = a.address === this.pick;
          return h_flex().id(`ask-agent-${a.address}`).h(32).px(10).gap(10).items_center().rounded(7).border_1().cursor_pointer()
            .border_color(on ? t.accent : t.border).when(on, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => { this.pick = a.address; cx.notify(); })
            .child(div().size(13).flex_none().rounded(7).border_1().border_color(on ? t.accent : t.input).flex().items_center().justify_center().when(on, (e) => e.child(div().size(6).rounded(3).bg(t.accent))))
            .child(div().font_medium().child(a.app ?? a.program?.name ?? "agent"))
            .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`${a.space_name} / ${a.tab_name}`))
            .child(div().flex_none().text_size(11).text_color(a.status === "working" ? t.ansi3 : a.status === "blocked" ? t.ansi1 : t.dim).child(STATUS[a.status] ?? a.status));
        })))
      .child(label("Your question"))
      .child(div().id("ask-q-box").rounded(7).border_1().border_color(t.border).bg(t.background).on_mouse_down("left", () => this.q.focus()).child(Textarea.new(this.q).h(110).px(10).py(8).text_size(12.5).text_color(t.foreground)))
      .when(Boolean(this.error), (e) => e.child(div().pt(10).text_size(12).text_color(t.ansi1).child(this.error)))
      .when(this.busy && this.slow, (e) => e.child(v_flex().mt(10).p(10).gap(4).rounded(8).border_1().border_color(t.ansi3).bg(t.ansi3 + "22").text_size(12).text_color(t.foreground)
        .child(div().font_semibold().child(`Waiting for ${this.agentName}…`))
        .child(div().text_color(t.muted).child("You are typing in its input box right now, so Herdr waits for a short pause in your typing before it sends. It goes as soon as you stop. You can close this window: it will still be delivered."))))
      .child(div().flex_1())
      .child(h_flex().pt(12).gap(8).items_center().child(div().flex_1().text_size(11).text_color(t.dim).child(this.busy ? "" : "⌘↵ to send"))
        .child(button("ask-copy", "Copy prompt", false, (_e, cx) => this.copy(cx)))
        .child(this.busy && this.slow ? button("ask-close", "Close, deliver later", true, () => closeOverlay(props().overlay))
          : button("ask-send", this.busy ? "Sending…" : "Ask", true, (_e, cx) => this.ask(cx))));
  }
}
