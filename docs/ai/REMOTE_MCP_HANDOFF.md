# 线上版远程 MCP 开发交接

本地 MCP 1.14.0 对 `make_note_reference` 增加同篇的 `refs` 或 `noteId` 和 `blockIds`。远程适配需在当前用户和资料库内逐个检查目标块读取权限，支持 `title` 固定行内显示文字，保留未自定义的动态标题和旧链接。审批、撤回与删除需要追踪组内全部来源。验收见[多块合引示例](../wiki/22-ai-workspace.md#把多个内容块合成一个行内引用)和 `server/mewikiMcp.test.ts`。

本地 MCP 1.13.0 新增 `make_note_reference`、`validate_review_draft` 与 `resume_review_draft`。远程适配须保持按用户、库、连接隔离的暂存区，默认只读正式版，草稿读取显式传 `draft:true`。续写只能读取明确指定、尚未处理的本库外部批次。重交必须比较原记录版本并原子归档，不可覆盖用户审阅决定。部署前同步验证依赖审批、撤回保护及[示例](../wiki/22-ai-workspace.md#让智能体引用还没审批的定理)。

本地 MCP 1.12.0 在 `get_capabilities` 和 `get_edit_schema` 中提供 `decoration` 修饰块。远程适配需同步空白块高度限制、分页符的定位、会话快照与审批撤回。字段示例见[修饰块](../wiki/22-ai-workspace.md#让智能体插入留白和分页符)。

本地 MCP 1.11.0 的公式写入在生成建议时共用 `prepareFormulaFields` 和 `assertEditableFormulaParts`。远程适配须同步能力说明、`get_edit_schema` 的 `formulaExample`、新建笔记独立公式拆分及错误时保留原暂存稿的行为。旧会话的恢复和回放不套用新规则。详见[可编辑公式](../wiki/22-ai-workspace.md#让外部智能体写入可编辑公式)。

本地 MCP 1.10.0 支持修改笔记标题与属性、删除整篇、删除或移动内容块和标签页。用 `read_block` 的 `includeDescendants` 读取嵌套内容，大块按 `nextOffset` 分页。使用示例见[笔记改名与整块删除](../wiki/22-ai-workspace.md#让外部智能体改名移动和删除内容)。远端按账户和资料库隔离分页范围，测试审批冲突、撤回和重放后再声明对应操作。

本地 MCP 1.9.0 提供符号、术语和文献的增改、删除及批量审阅。修改已有词条先用 `read_dictionary_entry` 读取，新增符号的 `entryId` 可在同一批中用于术语关联。远程适配须同时支持分类型的审阅记录、关联检查和撤回。详见[操作手册](../wiki/22-ai-workspace.md#让外部智能体管理术语符号和文献)。

在 `D:\Projects\Develop\MeWiki-Server` 实现经账号授权的远程 MCP。先阅读两仓库的 AGENTS.md 和社区版版本维护说明。按社区版已验证提交整合共享代码，保留线上账号、存储和部署适配。当前社区版涉及未提交改动，启动线上实现前请核对共享入口是否已有可整合提交。

## 共用契约

社区版入口为 `src/ai/externalReview.ts`。使用 `externalAiTools` 发布工具，使用 `createExternalAiReview(backend)` 调用。首版支持搜索笔记和词典，读取笔记和具体块，读取编辑 schema，暂存内容块修改／插入和流程卡修改。调用 `submit_review` 才生成可审阅对话。一个连接绑定一个资料库，未提交草稿存在连接内。本地 1.8.0 在修订变化后保留原始建议，失效的读取范围需要重读。远程接入时一并测试 `get_review_draft` 预检、`discard_review_items` 指定移除、`submit_review` 的 `draftId` 重试与连接隔离。远程端只有在授权、目录和快照验证一致时才能公布这些工具。已提交建议继续通过现有审核流程重新校验。外部工具无批准、应用、撤回或直接写笔记入口。

同步使用 `externalAiInstructions` 初始化客户端。能力查询返回模块和原生内容类型；读取入口包含完整词条、基础理论分类查询和理论地图。可在已授权的适配器中传入 `libraryName`，供能力查询和提交回执显示库名。

本地 MCP 1.7.0 提供只读工具 `make_literature_reference`。远程端接入时，限定来源为当前授权资料库和本连接本批已暂存的新题录。按稳定 ID 与可选页码生成 `referenceMarkdown`，用现有笔记建议写入正文。批准时复核文献可用性，覆盖同批批准、先批题录、单独批准含待审文献的正文、跨连接与跨库拒绝。通过验证后再在 `literature.tools` 发布该能力。示例见[让智能体插入文献角标](../wiki/22-ai-workspace.md#让智能体插入文献角标)。

本地 MCP 1.5.0 支持 `note-create`。服务版需先接通创建建议、会话恢复、审批和撤回，再在 `review.actions` 声明支持。仅接收标题、分区、目录、标签与可选 Markdown 正文，禁止客户端指定目标 ID 或 `noteBlocks`。服务端固定当前用户和资料库，`library` 仅表示该库内分区。用回执中的 `noteId` 组装同批内容，保留原 `proposalId`，提交后整篇只占一项。核对同名不覆盖、其他连接不能追加、后续编辑和引用保护，以及跨库拒绝。示例见[外部新建笔记](../wiki/22-ai-workspace.md#让外部智能体新建笔记)。

本地 MCP 1.6.0 增加通用文献库搜索、完整读取及 `literature-save`／`literature-delete` 建议。服务版在自身的账户／库授权、会话恢复、审批和撤回链全部可用之前，不得在能力声明中发布这些操作。接入时沿用稳定文献 ID，修改或删除前检查完整读取记录，保存前校验 DOI／引用键唯一性与正文引用保护；按“目标类型＋稳定 ID”分开文献和笔记审阅。PDF 不开放原件读取或创建，题录更新应保留已有附件引用；也不能通过 proposal 字段替换附件。批准、版本记录和撤回应走现有授权事务。

接入本地 MCP 1.4.0 的标签页能力时，同步更新工具与审批两端。读取正文 `examples` 的 `tabs`，改名用 `tab-update` 和顶层 `title`，新增用 `tab-insert` 和可选 `beforeTabId`。向新页继续插入时原样传回 `container`，新建整组则使用回执中 `tabs[i].container`。同一批次的子块经校验合入新页或新组，返回 `combined: true` 和所属建议 ID。转发层须保持同一会话绑定、回执和建议的内部快照字段，不能让客户端直接提交 `tabBlocks`、`block` 或 `fields.tabs`。回归需覆盖旧页改名保留引用、同批新增页和引用、过期草稿、重开审批与撤回。

本地 MCP 1.16.0 用 `list_notes` 的 `foldersOnly:true` 分页查询目录，已归档笔记附带 `folderId` 与 `folderPath`。`note-create` 和 `note-update` 可指定同分区的 `fields.folderId`，空字符串移至未归档。接入时按授权范围过滤目录，待审、批准和撤回时检查分区与稳定 ID，禁止用显示路径定位或隐式创建目录。本地 MCP 1.18.0 新增显式目录建议 `folder-create`、`folder-rename`、`folder-move`、`folder-delete`。移植时需支持整库授权、已读目录校验、分区隔离、草稿内稳定 ID、同级排序、上提成员及撤回冲突保护。服务版完成目录存储、范围校验、审阅与撤回后再对外声明支持。参见[笔记目录](../wiki/22-ai-workspace.md#让智能助理整理笔记目录)。

长笔记可用 `read_note_sections` 分页查看标题树，随后携带 `sectionId` 读取章节原生块。外部接入沿用同一资料库授权与 `submit_review`；聊天内的 `update_edit_task` 由觅维会话管理。

公式的 `fields.conditions` 使用笔记正文的 Markdown，`fields.showExplanation` 控制正文显示。直接使用共享编辑 schema 和读工具返回的引用字段。符号为 `entry.resolved.markdown`，术语为 `entry.referenceMarkdown`，笔记为 `referenceMarkdown`。

公式推导依据使用 `fields.derivationReferences`，每组包含 `title`、`sourceNoteId` 和非空 `blockIds`。通过 `get_edit_schema` 查询 `blockType: "formula"`。修改时先 `read_block` 核对已有公式，新增或变更的每组须先完整 `read_note` 读取授权来源笔记，再 `read_block` 逐一核对所选块。通过 `propose_edit` 传入完整分组数组，省略该字段保留原值，传入 `[]` 清空。调用 `submit_review` 交由用户审阅。

术语有可用关联符号时，`read_dictionary_entry` 还返回 `entry.linkedSymbol` 与 `entry.referenceWithSymbolMarkdown`。直接复制组合 Markdown 可在正文或公式解释说明同时显示术语和符号。本地 MCP 1.15.0 中，`entry.linkedTerm` 只概括默认实例。`entry.linkedTerms` 最多返回前 50 个关联及实例写法，数量见 `linkedTermCount`。`term-save` 支持 `symbolBindings` 与 `symbolMatch`。使用 `x1`、`x2` 和 `x3` 分别表示右上角、右下角和右侧变量。链接同时携带指定的位置取值。保留待选公式项的 `pending`。这些字段经同一个已授权资料库快照解析。

## 对话历史中的批量审阅

本地版按笔记聚合待审建议。MCP 每批最多 120 项，`get_capabilities.review` 和 `propose_edit` 回执提供数量。服务版整合时需核对单批字节限制，并为外部建议接入 `AiConversationStore.reviews`。列表只需返回本账户本资料库的待审摘要和修订号。批量读写须在同一事务核验全部归属、版本及授权。提交回执包含读取时的版本和提交时间。保存适配器需要把笔记增量与审批记录一起提交，按操作 ID 查询丢失的回执。保留 `externalReview.events` 和实际变更，支持单独移出、恢复、解决冲突和撤回。外部智能体只能提出建议。完成适配前，其他存储继续使用原有的单段对话审阅入口。

## 服务版实现

1. 先检查现有线上认证、ACL、资料库版本和会话存储。提供标准的 MCP Streamable HTTP HTTPS 端点，按 MCP 客户端能力接入 OAuth 授权，使用短期、受众受限的访问凭据。账号只能明确授予一个库，分别控制读取和提交建议。退出授权或权限变化时立即终止访问。
2. 每个 MCP 会话绑定已验证的用户、资料库和权限。每次调用重验授权，忽略请求中试图修改归属的参数。适配器的 read 返回该库已保存的 notebook 和 revision。禁止服务端路径和可枚举的任意资料库接口。
3. archive 在同一数据库事务中校验资料库版本和权限，创建独立历史对话并写入建议。保留用户的当前对话。多实例部署需要共享会话状态或明确路由同一连接，并处理断线、过期、重复提交和限流。日志仅记录必要审计元数据。
4. 在线上已有的对话历史展示外部建议，使用现有的修改预览、批准、撤回和保存。批准时校验账号权限、库与建议基线，继续走现有并发保护；MCP 连接本身不提供批准接口。
5. 在测试账号与两套测试库验证跨账号、跨库拒绝，撤销授权，过期，以及同一连接多轮读取与提交。提交前后核对正文，只有用户批准后才写入。覆盖同时更新导致的提交失败与审批冲突，并用 Codex 或目标客户端验证 HTTPS 初始化、授权与工具调用。

线上部署、线上资料迁移和本地库同步分别验收。本轮本地实现不依赖线上部署。
