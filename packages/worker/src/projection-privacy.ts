/** 从受管工具的显示载荷剔除运行时私有字段，原地保留不需修改的普通 JSON 子树。 */
import { isRecord, MAX_JSON_VALIDATION_DEPTH } from "@omp-bot/contracts";

const privateKey =
  /^(?:proto|tojson|authorization|proxyauthorization|apikey|accesskey(?:id)?|secretaccesskey|accesstoken|refreshtoken|authtoken|clientsecret|password|passphrase|privatekey|credentials?|secrets?|token|headers|requestheaders|responseheaders|cookie|setcookie|env|environment|providermetadata|providerresponsemetadata)$/i;

/** 删除键包装的私有值，且不执行 getter、序列化钩子或自定义对象的方法。 */
export function displayToolPayload(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) {
    if (depth >= MAX_JSON_VALIDATION_DEPTH) throw new TypeError("工具载荷嵌套过深或含循环引用");
    let copy: unknown[] | undefined;
    for (let index = 0; index < value.length; index++) {
      const entry = Object.getOwnPropertyDescriptor(value, index);
      const raw: unknown = entry?.value;
      const selected = displayToolPayload(raw, depth + 1);
      if (!copy && (selected !== raw || !entry || !("value" in entry))) {
        // 前缀已经验证为自有数据项，拷贝不会触发 getter。
        copy = [];
        for (let previous = 0; previous < index; previous++) {
          copy.push(Object.getOwnPropertyDescriptor(value, previous)?.value);
        }
      }
      copy?.push(selected);
    }
    return copy ?? value;
  }
  if (isRecord(value)) {
    if (depth >= MAX_JSON_VALIDATION_DEPTH) throw new TypeError("工具载荷嵌套过深或含循环引用");
    const keys = Object.keys(value);
    let copy: Record<string, unknown> | undefined;
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index];
      if (key === undefined) continue;
      const privateField = privateKey.test(key.replace(/[-_]/g, ""));
      const entry = privateField ? undefined : Object.getOwnPropertyDescriptor(value, key);
      const raw: unknown = entry?.value;
      const selected = entry && "value" in entry ? displayToolPayload(raw, depth + 1) : undefined;
      if (!copy && (!entry || !("value" in entry) || selected !== raw)) {
        copy = Object.create(null) as Record<string, unknown>;
        for (let previous = 0; previous < index; previous++) {
          const name = keys[previous];
          if (name !== undefined) copy[name] = value[name];
        }
      }
      if (copy && entry && "value" in entry) copy[key] = selected;
    }
    return copy ?? value;
  }
  if (value !== null && typeof value === "object") throw new TypeError("工具载荷不是普通对象");
  return value;
}
