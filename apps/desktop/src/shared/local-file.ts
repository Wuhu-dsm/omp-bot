/** 正文入口按点击时的磁盘版本展示，和工具持久化快照分开。 */
export type LocalFile = {
  /** 主进程解析后的完整路径。 */ path: string;
  /** 磁盘字节数。 */ size: number;
} & (
  | { /** UTF 文本，包括网页源码。 */ kind: 'text'; /** 完整原文。 */ text: string }
  | { /** 可直接展示的本地媒体。 */ kind: 'image' | 'audio' | 'video'; /** 已限定类型和大小的媒体地址。 */ src: string }
  | { /** 不将无法呈现的内容当作文本。 */ kind: 'binary' | 'large' }
);

/** 定位到会话里的确切文件，不接受工作目录或外部 URL。 */
export interface FileTarget {
  /** 实时会话槽位或冷读历史标识。 */ chatId: string;
  /** 桌面会话中出现的文件名或路径。 */ path: string;
}
