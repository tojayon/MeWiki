# 线上版远程 MCP 开发交接

在 `D:\Projects\Develop\MeWiki-Server` 实现经账号授权的远程 MCP。先阅读两仓库的 AGENTS.md 和社区版版本维护说明。按社区版已验证提交整合共享代码，保留线上账号、存储和部署适配。当前社区版涉及未提交改动，启动线上实现前请核对共享入口是否已有可整合提交。

## 共用契约

社区版入口为 `src/ai/externalReview.ts`。使用 `externalAiTools` 发布工具，使用 `createExternalAiReview(backend)` 调用。首版支持搜索笔记和词典，读取笔记和具体块，读取编辑 schema，暂存内容块修改／插入和流程卡修改。调用 `submit_review` 才生成可审阅对话。一个连接绑定一个资料库，未提交草稿存在连接内。笔记版本变化会使该连接的草稿作废并要求重读。已提交建议继续通过现有审核流程重新校验。外部工具无批准、应用、撤回或直接写笔记入口。

同步使用 `externalAiInstructions` 初始化客户端。能力查询返回模块和原生内容类型；读取入口包含完整词条、基础理论分类查询和理论地图。可在已授权的适配器中传入 `libraryName`，供能力查询和提交回执显示库名。

接入本地 MCP 1.4.0 的标签页能力时，同步更新工具与审批两端。读取正文 `examples` 的 `tabs`，改名用 `tab-update` 和顶层 `title`，新增用 `tab-insert` 和可选 `beforeTabId`。向新页继续插入时原样传回 `container`，新建整组则使用回执中 `tabs[i].container`。同一批次的子块经校验合入新页或新组，返回 `combined: true` 和所属建议 ID。转发层须保持同一会话绑定、回执和建议的内部快照字段，不能让客户端直接提交 `tabBlocks`、`block` 或 `fields.tabs`。回归需覆盖旧页改名保留引用、同批新增页和引用、过期草稿、重开审批与撤回。

长笔记可用 `read_note_sections` 分页查看标题树，随后携带 `sectionId` 读取章节原生块。外部接入沿用同一资料库授权与 `submit_review`；聊天内的 `update_edit_task` 由觅维会话管理。

公式的 `fields.conditions` 使用笔记正文的 Markdown，`fields.showExplanation` 控制正文显示。直接使用共享编辑 schema 和读工具返回的引用字段。符号为 `entry.resolved.markdown`，术语为 `entry.referenceMarkdown`，笔记为 `referenceMarkdown`。

公式推导依据使用 `fields.derivationReferences`，每组包含 `title`、`sourceNoteId` 和非空 `blockIds`。通过 `get_edit_schema` 查询 `blockType: "formula"`。修改时先 `read_block` 核对已有公式，新增或变更的每组须先完整 `read_note` 读取授权来源笔记，再 `read_block` 逐一核对所选块。通过 `propose_edit` 传入完整分组数组，省略该字段保留原值，传入 `[]` 清空。调用 `submit_review` 交由用户审阅。

术语有可用关联符号时，`read_dictionary_entry` 还返回 `entry.linkedSymbol` 与 `entry.referenceWithSymbolMarkdown`。直接复制组合 Markdown 可在正文或公式解释说明同时显示术语和符号。符号读取中可用 `entry.linkedTerm` 查找术语定义。这些字段经同一个已授权资料库快照解析。

## 对话历史中的批量审阅

本地版按笔记聚合待审建议。MCP 每批最多 120 项，`get_capabilities.review` 和 `propose_edit` 回执提供数量。服务版整合时需核对单批字节限制，并为外部建议接入 `AiConversationStore.reviews`。列表只需返回本账户本资料库的待审摘要和修订号。批量读写须在同一事务核验全部归属、版本及授权。提交回执包含读取时的版本和提交时间。保存适配器需要把笔记增量与审批记录一起提交，按操作 ID 查询丢失的回执。保留 `externalReview.events` 和实际变更，支持单独移出、恢复、解决冲突和撤回。外部智能体只能提出建议。完成适配前，其他存储继续使用原有的单段对话审阅入口。

## 服务版实现

1. 先检查现有线上认证、ACL、资料库版本和会话存储。提供标准的 MCP Streamable HTTP HTTPS 端点，按 MCP 客户端能力接入 OAuth 授权，使用短期、受众受限的访问凭据。账号只能明确授予一个库，分别控制读取和提交建议。退出授权或权限变化时立即终止访问。
2. 每个 MCP 会话绑定已验证的用户、资料库和权限。每次调用重验授权，忽略请求中试图修改归属的参数。适配器的 read 返回该库已保存的 notebook 和 revision。禁止服务端路径和可枚举的任意资料库接口。
3. archive 在同一数据库事务中校验资料库版本和权限，创建独立历史对话并写入建议。保留用户的当前对话。多实例部署需要共享会话状态或明确路由同一连接，并处理断线、过期、重复提交和限流。日志仅记录必要审计元数据。
4. 在线上已有的对话历史展示外部建议，使用现有的修改预览、批准、撤回和保存。批准时校验账号权限、库与建议基线，继续走现有并发保护；MCP 连接本身不提供批准接口。
5. 在测试账号与两套测试库验证跨账号、跨库拒绝，撤销授权，过期，以及同一连接多轮读取与提交。提交前后核对正文，只有用户批准后才写入。覆盖同时更新导致的提交失败与审批冲突，并用 Codex 或目标客户端验证 HTTPS 初始化、授权与工具调用。

线上部署、线上资料迁移和本地库同步分别验收。本轮本地实现不依赖线上部署。
