import { FileCode } from 'lucide-react';
import { FILE_MARK_CLASS } from './tool.styles';

/** 与评审稿 tools/surface.js 共用图形；未知类型仍显示通用文件标记。 */
export function FileMark({ language }: { /** 从文件路径识别的语言。 */ language: string }) {
  let mark;
  if (language === 'ts' || language === 'tsx') {
    mark = <path d="M.4 4.1h9.2v2.2H6.2V16H3.8V6.3H.4zM18.6 4.9l-1 1.9c-.9-.5-1.7-.8-2.7-.8-1.1 0-1.8.4-1.8 1.2 0 .9.8 1.2 2.6 1.9 2.3.8 3.5 1.8 3.5 3.6 0 2.3-1.8 3.6-4.7 3.6-1.6 0-3.2-.4-4.3-1.3l1-2c1 .8 2.2 1.2 3.4 1.2 1.3 0 2-.4 2-1.3 0-.8-.7-1.2-2.5-1.9-2.3-.8-3.6-1.7-3.6-3.6 0-2.1 1.8-3.5 4.4-3.5 1.4 0 2.7.4 3.7 1z" />;
  } else if (language === 'md') {
    mark = <path d="M0 15V5h2.7l3 4.1L8.6 5h2.6v10H8.5V9.2l-2.8 3.9-3-3.9V15zm15.2-10h2.6v5.4H20l-3.5 4.3-3.6-4.3h2.3z" />;
  } else if (language === 'json') {
    mark = <path fill="none" stroke="currentColor" strokeLinejoin="round" strokeLinecap="round" strokeWidth="1.45"
      d="m10 1 8 4.5v9L10 19l-8-4.5v-9zM8 6.8v5c0 2-2 2-2.8.9m9-5.2c-2.7-2.1-5.9.8-2.2 2.2 4.9 1.8 1.2 4.8-1.6 2.6" />;
  } else return <FileCode size={15} className={FILE_MARK_CLASS} aria-hidden="true" />;
  return <svg className={FILE_MARK_CLASS} width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">{mark}</svg>;
}
