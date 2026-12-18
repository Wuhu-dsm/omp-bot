/** 用户主动选择的桌面媒体类型。 */
export type InputMediaKind = 'image' | 'audio' | 'video';

/** 按出现顺序保存的图片引用，同一原件可在多个位置出现。 */
export interface ImageAnchor {
  /** 窗口已授权的不透明图片凭据，不是磁盘路径。 */ assetId: string;
  /** 纯正文中的 UTF-16 插入位置。 */ offset: number;
}

/** 图片引用通过窗口授权后，只用同帧附件下标定位原件。 */
export interface InputImagePosition {
  /** 已核验附件数组中的零基下标。 */ index: number;
  /** 纯正文中的 UTF-16 插入位置。 */ offset: number;
}

/** 验证坐标落在正文的字符边界，不拆分代理对。 */
export function isInputOffset(text: string, offset: number): boolean {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length) return false;
  const left = text.charCodeAt(offset - 1), right = text.charCodeAt(offset);
  return !(left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff);
}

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
  /** 已发正文中内联图片的位置，旧回执不含此项。 */ offset?: number;
}
