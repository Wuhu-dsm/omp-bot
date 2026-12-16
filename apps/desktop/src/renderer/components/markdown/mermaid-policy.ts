// Mermaid 会在 DOM 中测量文字和形状。进入引擎前禁止改变配置、创建活动内容和引用资源。
const configuration = /%%[^\S\r\n]*\{|^[\uFEFF \t]*---[ \t]*\r?$/m;
const actionsAndStyles = /(?:^|[;\r\n])[^\S\r\n]*(?:click|links?|classDef|linkStyle|style)\b|\$link\s*=/i;
const resources = /<[!?/a-z]|!\[|\[[^[\]\r\n]+\]\s*\(|(?:^|[,{])\s*["']?(?:img|icon)["']?\s*:|(?:url|image-set)\s*\(|@import\b|\b(?:https?|ftp|file|data|blob|javascript|mailto):|(?:^|[\s"'(])\/\//i;
// 图形属性支持 YAML 字符转义，不允许用转义拼装资源字段或网址。
const encodedResource = /\\(?:x[\da-f]{2}|u[\da-f]{4}|U[\da-f]{8})/i;

/** 只将可离线绘制的封闭源码交给引擎；被拦截的内容仍可原样查看、复制。 */
export function isOfflineDiagram(source: string): boolean {
  return source.length > 0 && source.length <= 16384 &&
    !configuration.test(source) && !actionsAndStyles.test(source) && !resources.test(source) && !encodedResource.test(source);
}
