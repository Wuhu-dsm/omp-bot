/** 组合 Tailwind CSS 工具类列表，过滤假值并保持声明顺序。 */
export function cn(...classes: ReadonlyArray<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}
