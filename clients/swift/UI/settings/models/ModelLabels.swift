import SwiftUI

/// Public registry ids are kept intact for selection and accessibility.
enum ModelRoleName {
    static func label(_ id: String) -> String {
        switch id {
        case "default": "默认"
        case "smol": "轻量"
        case "slow": "深度思考"
        case "vision": "视觉"
        case "plan": "规划"
        case "commit": "提交"
        case "tiny": "微型模型"
        case "memory": "记忆"
        case "task": "子任务"
        case "advisor": "顾问"
        case "widget": "任务小组件"
        case "image": "图像生成"
        case "web": "网络搜索"
        case "speech": "语音合成"
        case "dictation": "语音听写"
        case "judge": "评判"
        default: id
        }
    }

    static func effort(_ value: String?) -> String {
        switch value {
        case nil, "inherit": "继承"
        case "persistent": "持续"
        default: ModelSelection.label(value)
        }
    }

    static func provider(_ id: String, displayName: String? = nil) -> String {
        guard let displayName, !displayName.isEmpty else { return id }
        return displayName
    }
}
