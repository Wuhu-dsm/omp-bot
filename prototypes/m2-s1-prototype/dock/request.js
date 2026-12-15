/** 请求卡与聊天输入器各自维护草稿。只从受支持的字段重建控件，不挂载来源文档。 */
window.ompDockRequest = (() => {
  const { esc } = window.OmpPickers;
  const glyph = window.reviewIcon;
  const text = value => esc(String(value ?? ""));
  const heading = (title, extra = "", symbol = "message") => `<header>
    ${glyph(symbol, 17)}
    <h3 id="dockTitle">${text(title)}</h3>${extra}</header>`;
  const actions = (label, cancel, context = "") => `<footer>${context}
    <span class="dk-error" role="alert"></span>
    ${cancel ? `<button type="button" class="dk-secondary" data-decline>${cancel}</button>` : ""}
    <button class="dk-primary" type="submit">${label}</button></footer>`;
  const command = item => `<div class="dk-command">${glyph("terminal", 16)}
    <code>${text(item.command)}</code></div>`;
  const directory = item => `<div class="dk-directory">${glyph("folder", 14)}<span>${text(item.cwd)}</span></div>`;

  function formFields(request) {
    const template = document.createElement("template");
    template.innerHTML = request.message;
    const fields = [...template.content.querySelectorAll("input, textarea, select")];
    const supported = ["text", "checkbox", "select-one", "textarea"];
    if (!fields.length || fields.some(el => !el.name || !supported.includes(el.type))) return null;
    return fields.map(el => ({
      name: el.name, label: [...(el.closest("label")?.childNodes || [])]
        .filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.data).join("").trim() || el.name,
      required: el.required, type: el.type, placeholder: el.placeholder,
      initial: el.type === "checkbox" ? el.checked : el.value,
      options: el.options && [...el.options].map(opt => [opt.value, opt.textContent]),
    }));
  }

  function renderField(field, i, fields) {
    const value = fields[field.name] ?? field.initial ?? "";
    const attrs = `data-field="${i}" aria-required="${!!field.required}"`;
    const hint = `placeholder="${text(field.placeholder)}"`;
    const label = field.label ? `<span>${text(field.label)}</span>` : "";
    if (field.type === "checkbox") return `<label class="dk-check">
      <input type="checkbox" ${attrs} ${value ? "checked" : ""}>${label}</label>`;
    let control;
    if (field.options) {
      control = `<select ${attrs}>${field.options.map(([v, name]) =>
        `<option value="${text(v)}" ${v === value ? "selected" : ""}>${text(name)}</option>`).join("")}</select>`;
    } else if (field.type === "textarea") {
      control = `<textarea rows="3" ${attrs} ${hint}>${text(value)}</textarea>`;
    } else control = `<input type="text" ${attrs} ${hint} value="${text(value)}">`;
    return `<label class="dk-field">${label}${control}</label>`;
  }

  function mount(card, item, answer) {
    const { method, fields } = item;
    const specs = method === "form" ? formFields(item) : [{
      name: "value", type: method === "editor" ? "textarea" : "text", required: true,
      initial: method === "editor" ? item.message : "", placeholder: method === "input" ? item.message : "",
    }];
    const content = specs ? `<div class="dk-fields">${specs.map((f, i) => renderField(f, i, fields)).join("")}</div>`
      : "<p>此表单含有暂不支持的字段，无法提交。</p>";
    card.innerHTML = heading(item.title) + `<div class="dk-content">${content}</div>` + actions("提交", "取消");
    const error = card.querySelector(".dk-error");
    const controls = [...card.querySelectorAll("[data-field]")];
    if (!specs) card.querySelector(".dk-primary").disabled = true;
    const read = el => el.type === "checkbox" ? el.checked : el.value;
    controls.forEach((el, i) => {
      if (!specs[i].label) el.setAttribute("aria-labelledby", "dockTitle");
      el.oninput = () => {
        fields[specs[i].name] = read(el);
        el.removeAttribute("aria-invalid");
        error.textContent = "";
      };
    });
    function invalid(el, message) {
      error.textContent = message;
      el.setAttribute("aria-invalid", "true");
      el.focus();
    }
    card.querySelector("[data-decline]").onclick = () => answer({ cancelled: true });
    card.onsubmit = e => {
      e.preventDefault();
      if (!specs) return;
      const empty = controls.findIndex((el, i) => specs[i].required &&
        (el.type === "checkbox" ? !el.checked : !el.value.trim()));
      if (empty >= 0) return invalid(controls[empty], "请填写" + (specs[empty].label || "回复内容"));
      const values = Object.fromEntries(controls.map((el, i) => [specs[i].name, read(el)]));
      answer({ cancelled: false, value: method === "form" ? values : values.value });
    };
  }

  function protection(card, blocked, restore) {
    const unknown = blocked.kind === "unknown";
    const body = unknown ? `<p>连接中断，命令可能已执行。请先核对本地结果，避免重复操作。</p>
      ${command(blocked)}${directory(blocked)}`
      : "<p>草稿与待发消息已保留。重新连接后可手动继续发送。</p>";
    card.innerHTML = heading(unknown ? "执行结果未知，已暂停发送" : "会话连接已断开", "", "alert") +
      `<div class="dk-content">${body}</div>` + actions(unknown ? "解除保护" : "重新连接", "",
        unknown ? `<label class="dk-check"><input type="checkbox" ${blocked.checked ? "checked" : ""}>我已核对执行结果</label>` : "");
    const check = card.querySelector("input");
    if (check) {
      const update = () => {
        blocked.checked = check.checked;
        card.querySelector(".dk-primary").disabled = !blocked.checked;
      };
      check.onchange = update;
      update();
    }
    card.onsubmit = e => { e.preventDefault(); restore(); };
  }
  return { mount, protection };
})();
