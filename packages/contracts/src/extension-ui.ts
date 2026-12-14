import type { ArtifactRef } from "./artifacts.js";
import type { ExtensionUIBlockingPrimitive } from "./extension-ui-methods.js";
import type { SessionLeaseIdentity } from "./lease-header.js";
import type { JsonRecord } from "./validators.js";

export type { ExtensionUIBlockingPrimitive } from "./extension-ui-methods.js";
export {
  EXTENSION_UI_BLOCKING_PRIMITIVES,
  EXTENSION_UI_ONE_WAY_SIGNALS,
  EXTENSION_UI_OPTIONAL_OMITTED_S1,
  EXTENSION_UI_SYNC_MIRRORED_GETTERS,
  EXTENSION_UI_TUI_OUT_OF_SCOPE,
} from "./extension-ui-methods.js";

/** 原请求、响应和撤销必须使用相同请求标识及租约。 */
export interface ExtensionUIRequestIdentity extends SessionLeaseIdentity {
  /** 交互请求标识；成功响应后只能消费一次。 */
  readonly requestId: string;
}

/** 文本选项及其显示说明。 */
export interface ExtensionSelectOption {
  /** 提交时返回的显示标签。 */
  readonly label: string;
  /** 可选的选项说明。 */
  readonly description?: string;
}

/** 富问答选项。 */
export interface AskDialogOption extends ExtensionSelectOption {
  /** 选项的预览内容。 */
  readonly preview?: string;
}

/** 富问答中的一道问题。 */
export interface AskDialogQuestion {
  /** 问题标识。 */
  readonly id: string;
  /** 问题正文。 */
  readonly question: string;
  /** 可选的小标题。 */
  readonly header?: string;
  /** 可选答案。 */
  readonly options: readonly AskDialogOption[];
  /** 是否允许多选。 */
  readonly multi?: boolean;
  /** 推荐选项的零基序号。 */
  readonly recommended?: number;
}

/** 富问答提交中一道题的答案。 */
export interface AskDialogAnswerItem {
  /** 原问题标识。 */
  readonly id: string;
  /** 提交时的问题正文。 */
  readonly question: string;
  /** 提交时的选项标签。 */
  readonly options: readonly string[];
  /** 原问题是否允许多选。 */
  readonly multi: boolean;
  /** 用户选择的选项标签。 */
  readonly selectedOptions: readonly string[];
  /** 用户自填的答案。 */
  readonly customInput?: string;
  /** 自填答案中的图片引用。 */
  readonly customInputImages?: readonly ArtifactRef[];
  /** 用户为答案附加的说明。 */
  readonly note?: string;
  /** 说明中的图片引用。 */
  readonly noteImages?: readonly ArtifactRef[];
  /** 说明依附的选项标签；省略表示说明依附于自填答案。 */
  readonly noteOption?: string;
  /** 是否因超时自动采用推荐选项。 */
  readonly timedOut?: boolean;
}

/** 附加到表单选项或判定卡片的说明。 */
export interface OptionNoteDto {
  /** 表单字段名。 */
  readonly name: string;
  /** 该字段面向用户的问题。 */
  readonly question: string;
  /** 所选选项的界面标签。 */
  readonly option: string;
  /** 提交值；跳过卡片时省略。 */
  readonly value?: string | boolean;
  /** 说明正文。 */
  readonly text: string;
  /** 按正文标记顺序排列的图片引用。 */
  readonly images?: readonly ArtifactRef[];
}

/** 原请求明确开放的目录或目标审批。 */
export interface ExtensionApprovalGrant {
  /** 记忆授权所适用的范围。 */
  readonly scope: "folder" | "target";
  /** 本会话内记住授权的标签。 */
  readonly label: string;
  /** 跨会话记住授权的标签。 */
  readonly alwaysLabel: string;
}

/** 审批提示正文与原请求允许的授权范围。 */
export interface ExtensionApprovalPrompt {
  /** 详细审批文案或外置正文占位摘要。 */
  readonly full: string;
  /** 紧凑审批文案。 */
  readonly compact: string;
  /** 本会话批准的标签；省略则不允许该范围。 */
  readonly session?: string;
  /** 原请求允许记住的授权范围。 */
  readonly grants?: readonly ExtensionApprovalGrant[];
}

/** 审批操作的最终答复。 */
export type ExtensionApprovalAnswer =
  | "once"
  | "session"
  | "deny"
  | {
      /** 原请求开放的目录或目标范围。 */
      readonly grant: ExtensionApprovalGrant["scope"];
      /** 是否允许跨会话记住该授权。 */
      readonly always: boolean;
    };

interface RequestDetails {
  /** 选择器的标题及选项。 */
  readonly select: {
    /** 对话框标题。 */
    readonly title: string;
    /** 供用户选择的标签或结构化选项。 */
    readonly options: readonly (string | ExtensionSelectOption)[];
  };
  /** 需要用户确认的事项。 */
  readonly confirm: {
    /** 对话框标题。 */
    readonly title: string;
    /** 待确认的内容。 */
    readonly message: string;
  };
  /** 单行文本输入参数。 */
  readonly input: {
    /** 对话框标题。 */
    readonly title: string;
    /** 输入框占位提示。 */
    readonly placeholder?: string;
    /** 是否隐藏输入内容。 */
    readonly secret?: boolean;
  };
  /** 富问答输入参数。 */
  readonly askDialog: {
    /** 用户需要回答的问题。 */
    readonly questions: readonly AskDialogQuestion[];
  };
  /** 普通表单参数。 */
  readonly formDialog: FormRequestDetails;
  /** 允许拒绝的表单参数。 */
  readonly declinableFormDialog: FormRequestDetails;
  /** 审批输入参数。 */
  readonly approve: {
    /** 提示内容与唯一有效的授权范围。 */
    readonly prompt: ExtensionApprovalPrompt;
  };
  /** 多行文本编辑参数。 */
  readonly editor: {
    /** 编辑器标题。 */
    readonly title: string;
    /** 编辑器预填内容。 */
    readonly prefill?: string;
    /** 是否采用提示词编辑样式。 */
    readonly promptStyle?: boolean;
  };
}

interface FormRequestDetails {
  /** 要显示的表单 HTML；超预算时可用空字符串及外置引用。 */
  readonly html: string;
}

/** Worker 发起的按原语区分的阻塞交互请求。 */
export type ExtensionUIRequest = {
  [Primitive in ExtensionUIBlockingPrimitive]: ExtensionUIRequestIdentity &
    RequestDetails[Primitive] & {
      /** 当前请求使用的交互原语。 */
      readonly primitive: Primitive;
      /** 从请求展示开始计算的超时毫秒数。 */
      readonly timeoutMs?: number;
      /** 超预算的提示内容引用。 */
      readonly promptRef?: ArtifactRef;
    };
}[ExtensionUIBlockingPrimitive];

interface Cancelled {
  /** 用户关闭对话框而未提交。 */
  readonly kind: "cancelled";
}

interface ValueSubmit {
  /** 用户提交所选或输入的文本。 */
  readonly kind: "submit";
  /** 用户选择或输入的文本。 */
  readonly value: string;
}

interface FormSubmit {
  /** 用户提交表单。 */
  readonly kind: "submit";
  /** 按表单字段组织的当前值。 */
  readonly data: JsonRecord;
  /** 用户为选项或卡片添加的说明。 */
  readonly notes?: readonly OptionNoteDto[];
  /** 按字段名分组的图片引用。 */
  readonly images?: Readonly<Record<string, readonly ArtifactRef[]>>;
  /** 是否因超时自动提交当前值。 */
  readonly timedOut?: boolean;
}

interface ResponseResults {
  /** 选择器响应。 */
  readonly select: ValueSubmit | Cancelled;
  /** 文本输入响应。 */
  readonly input: ValueSubmit | Cancelled;
  /** 编辑器响应。 */
  readonly editor: ValueSubmit | Cancelled;
  /** 确认框响应。 */
  readonly confirm:
    | Cancelled
    | {
        /** 用户作出明确选择。 */
        readonly kind: "submit";
        /** 用户是否确认。 */
        readonly confirmed: boolean;
      };
  /** 富问答响应。 */
  readonly askDialog:
    | Cancelled
    | {
        /** 关闭问答框并进入常规对话。 */
        readonly kind: "chat";
      }
    | {
        /** 用户提交答案，或超时自动提交推荐答案。 */
        readonly kind: "submit";
        /** 逐题提交的答案。 */
        readonly answers: readonly AskDialogAnswerItem[];
        /** 是否因超时自动提交。 */
        readonly timedOut?: boolean;
      };
  /** 普通表单响应。 */
  readonly formDialog: FormSubmit | Cancelled;
  /** 可拒绝的表单响应。 */
  readonly declinableFormDialog:
    | FormSubmit
    | Cancelled
    | {
        /** 用户主动拒绝提交。 */
        readonly kind: "declined";
      };
  /** 审批响应。 */
  readonly approve:
    | Cancelled
    | {
        /** 用户提交明确的审批结果。 */
        readonly kind: "submit";
        /** 用户选择的审批结果。 */
        readonly answer: ExtensionApprovalAnswer;
      };
}

/** 界面针对单次阻塞交互发送的响应。 */
export type ExtensionUIResponse = {
  [Primitive in ExtensionUIBlockingPrimitive]: ExtensionUIRequestIdentity & {
    /** 对应原请求的交互原语。 */
    readonly primitive: Primitive;
    /** 该原语独立的响应载荷。 */
    readonly result: ResponseResults[Primitive];
  };
}[ExtensionUIBlockingPrimitive];

/** 渲染进程可提交的阻塞响应，不允许授予会话或目标范围权限。 */
export type RendererSafeUiResponse =
  | Exclude<
      ExtensionUIResponse,
      {
        /** 审批响应使用下方受限的授权范围。 */
        readonly primitive: "approve";
      }
    >
  | (ExtensionUIRequestIdentity & {
      /** 对应原请求的审批原语。 */
      readonly primitive: "approve";
      /** 渲染进程只能取消、拒绝或批准此次请求。 */
      readonly result:
        | Cancelled
        | {
            /** 用户提交明确的审批结果。 */
            readonly kind: "submit";
            /** 仅批准此次请求，或拒绝请求。 */
            readonly answer: "once" | "deny";
          };
    });

/** 接收阻塞响应时可用于核对的请求状态。 */
export interface ExtensionUIResponseContext {
  /** 当前等待响应且尚未过期或撤销的原始请求；所有审批响应均须提供。 */
  readonly activeUiRequest?: ExtensionUIRequest;
  /** 已消费的请求标识；审批必须提供查询结果，空集合表示确认尚未消费。 */
  readonly consumedRequestIds?: ReadonlySet<string>;
}

/** Worker 撤回正在等待的阻塞交互。 */
export interface ExtensionUICancel extends ExtensionUIRequestIdentity {
  /** 请求撤回原因。 */
  readonly reason: string;
}

/** 界面主动同步给 Worker 的本地镜像。 */
export interface MirroredUiState {
  /** 当前编辑器草稿。 */
  readonly editorText: string;
  /** 当前是否展开工具调用。 */
  readonly toolsExpanded: boolean;
  /** 镜像版本号，从零开始递增。 */
  readonly revision: number;
}

export type { ExtensionUISignal } from "./extension-ui-signals.js";
export type { ExtensionUIResponseError } from "./extension-ui-validators.js";
export {
  isRendererSafeUiResponse,
  shouldApplyEditorRevision,
  validateExtensionUICancel,
  validateExtensionUIRequest,
  validateExtensionUIResponse,
  validateExtensionUIResponsePayload,
  validateExtensionUISignal,
  validateMirroredUiState,
} from "./extension-ui-validators.js";
