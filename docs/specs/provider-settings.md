# 模型供应商与自定义格式配置规格

> **两份规格并存（不合并、不删除）**：建议保留 [desktop-providers.md](desktop-providers.md) 作为供应商登录、模型目录与用量的现行规格；本文保留为自定义供应商表单、接口格式与 `models.yml` 字段对照，不替代前者。
>
> **矛盾点**：
> 1. 本文写主进程读写 `<agentDir>/models.yml`、主进程请求上游 `/models`；`desktop-providers.md` 写仅 Worker 调用 SDK。现行实现是：自定义供应商配置由主进程读写 `models.yml`，登录与目录仍走 Worker/SDK。
> 2. 本文把自定义供应商放在「供应商」分页内；`desktop-providers.md` 以「供应商」「模型」两页描述登录与目录，未互链本文。
> 3. 本文未写现行 OMP 锁定版本；现行锁定为 19.7.1。

## 1. 目标与范围

1. 在桌面端「设置」弹窗的「供应商」（`providers`）分页内整合自定义供应商配置，**不单独设立顶级设置分页**；在「供应商」列表页顶部操作区提供「自定义供应商」入口按钮，点击进入自定义供应商配置子页（保留首版供应商标签栏与表单），保存配置完成或点击返回 / 按 `Esc` 后回到刚刚的「供应商」列表页并刷新目录。
2. 支持查看、编辑已有供应商（如 `workbuddy`），以及新增、删除自定义供应商。
3. 支持为供应商及单模型选择三种核心接口格式：
   - `openai-responses`（OpenAI Responses）
   - `openai-completions`（OpenAI Completions）
   - `anthropic-messages`（Claude / Anthropic）
4. 支持在供应商配置中手动添加、编辑、删除模型，并提供「拉取模型列表」功能从上游接口测试并导入模型。
5. 支持配置模型的思考能力（`reasoning` 开关）：自定义模型默认开启 `reasoning: true`（可按模型手动切换）；已有或动态发现的模型（如 `workbuddy`）支持通过静态模型条目或 `modelOverrides` 覆盖 `api` 与 `reasoning`，开启后在工作台模型选择器中解锁四档思考等级滑轨（低 / 中 / 高 / 极高）。

## 2. 状态所有者与安全边界

- **配置持久化**：`<agentDir>/models.yml` 为唯一持久化真相源；主进程负责读写与 YAML 序列化，不暴露任意文件读写接口给渲染进程。
- **密钥隔离**：真实 `apiKey` 仅保存在 `models.yml` 与主进程/Worker 内部，**绝不下发至渲染进程**。主进程向渲染进程投影 `ProviderSummary` 时，仅返回 `hasApiKey: boolean` 与脱敏提示 `apiKeyHint`（如前 4 后 4 掩码）。
- **增量更新与字段保留**：编辑已有供应商（如 `workbuddy`）时，仅更新表单管理的字段（`api`、`baseUrl`、`apiKey`、`models`、`modelOverrides`），保留 `models.yml` 中原有的其他字段（如 `discovery`、`headers`、`compat`、`auth`、`authHeader`、`type` 等）及文件内其他顶级配置。
- **密钥更新语义**：保存时若 `apiKey` 未提供（`undefined`），保留原有密钥；若提供非空字符串，则覆盖为新密钥；若显式要求清除（`clearApiKey: true`），则移除 `apiKey` 字段。

## 3. 接口契约（Desktop IPC）

在 `apps/desktop/src/shared/desktop.ts` 的 `Desktop` 契约中新增 `providers` 分组：

- `providers.list(): Promise<ProviderSummary[]>`：读取 `<agentDir>/models.yml`，返回所有已配置供应商的脱敏摘要（含其动态缓存模型标识提示或已有 `modelOverrides`）。
- `providers.save(input: SaveProviderInput): Promise<{ providers: ProviderSummary[]; models: ModelSummary[] }>`：校验并写入供应商配置到 `<agentDir>/models.yml`，返回最新供应商列表与冷态模型目录 `coldModels(agentDir)`。
- `providers.remove(id: string): Promise<{ providers: ProviderSummary[]; models: ModelSummary[] }>`：从 `<agentDir>/models.yml` 移除指定供应商，返回最新供应商列表与冷态模型目录。
- `providers.fetchModels(input: FetchProviderModelsInput): Promise<DiscoveredProviderModel[]>`：在主进程根据 `api`、`baseUrl`、`apiKey`（若未传且指定了已有 `providerId`，则回退使用已保存密钥）请求上游模型列表接口，返回解析后的模型列表供前端勾选导入。

## 4. 冷态目录与 Worker 同步

- `apps/desktop/src/main/catalog.ts` 的 `coldModels(agentDir)` 在合并 `models.db` 缓存模型与 `config.models` 后，必须应用 `config.modelOverrides`（覆盖 `name`、`reasoning`、`contextWindow`、`api`、`kind`），并继续过滤图片模型（`kind === 'image'` 或 `api === 'openai-images'`）。
- 渲染进程保存或删除供应商后，立即用返回的 `models` 更新工作台模型列表，并同步更新欢迎页或当前未发送草稿中对应模型的 `reasoning` 等属性（若当前模型已被移除则回退到目录首项或空）。
- Worker 侧 `SdkAdapter` 在 `listModels()` 与 `prompt()` 切换模型时刷新离线静态配置（`modelRegistry.refresh("offline")`），确保已启动的会话无需重启桌面端即可感知 `models.yml` 的新增与修改。

## 5. 验收场景

1. **统一入口与新增自定义供应商**：设置侧栏不展示独立的「自定义供应商」分页；进入「供应商」分页后，在顶部点击「自定义供应商」入口按钮进入首版配置面板，新建供应商（如 `custom-openai`），选择 `openai-responses`、`openai-completions` 或 `anthropic-messages` 格式，填写 `baseUrl`、`apiKey`，手动添加或拉取导入模型（默认开启「支持思考」）并点击「保存配置」；保存成功后自动返回刚刚的「供应商」列表页并展示保存提示，`models.yml` 正确落盘，模型选择器立即出现该模型且支持四档思考等级。
2. **编辑已有供应商与返回导航**：从「供应商」页顶部进入自定义供应商子页后可打开已有供应商（如 `workbuddy`），修改其 `api` 格式、`baseUrl`、`apiKey`（不填则保留原密钥）、静态模型或对已缓存模型覆盖 `reasoning`/`api`；保存后原有 `discovery` 等未编辑字段不丢失并返回「供应商」列表页，也可随时通过顶部「返回」按钮或 `Esc` 键返回「供应商」列表页并保持原有滚动与焦点位置。
3. **拉取模型列表**：填写 `baseUrl` 与 `apiKey` 后点击「拉取模型列表」，主进程请求上游 `/models` 并返回候选列表，支持一键导入所选模型并默认开启思考开关。
4. **安全与回归**：IPC 返回的供应商摘要中不含明文 `apiKey`；设置内搜索与全局搜索「供应商」「自定义供应商」均正确导向「供应商」页；`arch:guard`、`typecheck` 与单元测试全部通过。
