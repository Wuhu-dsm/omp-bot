/** 用户主动选择的桌面媒体类型。 */
export type InputMediaKind = 'image' | 'audio' | 'video';

/** 二进制原件由主进程根据不透明标识还原路径，不在帧中传大文件。 */
export type InputAttachment = {
  /** 普通文件与目录只以路径引用。 */ kind: InputMediaKind | 'file' | 'folder';
  /** 主进程已准入并复核过的本地路径。 */ path: string;
  /** 展示文件名，禁止作为路径使用。 */ name: string;
} | {
  /** 仅把大段粘贴保存到当前会话文件。 */ kind: 'paste';
  /** 初始粘贴内容，其他展开或包裹策略随正文交付。 */ text: string;
  /** 折叠、结构化包裹或原生会话文件。 */ mode: 'inline' | 'xml' | 'file';
};

/** 记录实际交付方式，不把原始媒体或粘贴的内容重复写入桌面结算。 */
export interface InputReceipt {
  /** 原始附件类别。 */ kind: InputAttachment['kind'];
  /** 已脱敏的展示名称。 */ name: string;
  /** 原件、抽帧预览、文件引用或消息正文。 */ delivery: 'original' | 'preview' | 'reference' | 'inline';
  /** 会话文件的受限引用。 */ ref?: string;
}
