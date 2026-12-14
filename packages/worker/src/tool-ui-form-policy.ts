/** 普通表单不是密文通道；只检查惰性解析得到的控件属性，不执行原 HTML。 */
import { parseHTML } from "@oh-my-pi/pi-utils/dom";

const controls = "input, textarea, select";

/** 同时识别 Chromium 可解析的控件和原生 SDK 宽松解析得到的控件。 */
export function hasPasswordControl(html: string): boolean {
  let blocked = false;
  new HTMLRewriter()
    .on(controls, {
      element(control) {
        if (blocked) return;
        const type = control.tagName === "input" ? control.getAttribute("type") : null;
        blocked = isPassword(
          decodeAttribute(type),
          decodeAttribute(control.getAttribute("autocomplete")),
        );
      },
    })
    .transform(html);
  if (blocked) return true;
  return parseHTML(html)
    .document.querySelectorAll(controls)
    .some((control) =>
      isPassword(
        control.localName === "input" ? (control.getAttribute("type") ?? "") : "",
        control.getAttribute("autocomplete") ?? "",
      ),
    );
}

function isPassword(type: string, autocomplete: string): boolean {
  return (
    type.trim().toLowerCase() === "password" ||
    autocomplete
      .toLowerCase()
      .split(/[\t\n\f\r ]+/)
      .some((token) => token === "current-password" || token === "new-password")
  );
}

function decodeAttribute(value: string | null): string {
  // HTMLRewriter 返回未解码属性。要识别的关键字均为 ASCII；这里只还原其字符和分隔符。
  return (value ?? "").replace(
    /&#(?:x([0-9a-f]+)|(\d+));?|&(Tab|NewLine);/gi,
    (raw, hex, decimal, space) => {
      if (space) return space.toLowerCase() === "tab" ? "\t" : "\n";
      const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
      return code > 0 && code < 128 ? String.fromCharCode(code) : raw;
    },
  );
}
