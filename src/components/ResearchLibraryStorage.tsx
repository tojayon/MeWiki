import { useLocale } from "../i18n/react.ts";
import {t, localizeError, getLocale as interfaceLocale } from "../i18n/locale.ts";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  Download,
  FolderOpen,
  History,
  RefreshCw,
  Upload,
} from "lucide-react";
import type { SettingsSection } from "../state/settingsNavigation.ts";
import {
  parseResearchLibraryFile,
  RESEARCH_LIBRARY_FILENAME,
  SQLITE_LIBRARY_FILENAME,
  researchLibrarySummary,
  type ResearchLibrarySummary,
} from "../state/researchLibraryFile.ts";
import type {
  LibraryHistoryEntry,
  LibraryInspection,
} from "../state/researchLibraryClient.ts";
import type { useResearchLibrary } from "../state/useResearchNotebook.ts";
import { autosaveDelays } from "../state/notebookAutosave.ts";
import { librarySaveLabel } from "./researchLibraryStatus.ts";
import UiInfo from "./UiInfo.tsx";
import "./ResearchLibraryStorage.css";
import { researchMediaClient } from "../state/researchMediaClient.ts";
import type { ObjectStorageInput, ObjectStorageStatus } from "../domain/researchObjectStorage.ts";
import { useLibraryWorkspace } from '../state/LibraryWorkspaceContext.ts';
import {
  createBrowserMediaArchive,
  releaseBrowserMediaArchive,
} from "../state/researchMediaArchive.ts";

type Library = ReturnType<typeof useResearchLibrary>;
const date = (value: string) =>
  new Date(value).toLocaleString(interfaceLocale(), { hour12: false });
function Counts({ value }: { value: ResearchLibrarySummary }) {
  useLocale();
  return (
    <span className="research-storage-counts">
      {value.foundations}  {t("篇基础理论 ·")} {value.notes}  {t("篇研究记录 ·")}{" "}
      {value.symbols}  {t("个符号 ·")} {value.maps}  {t("张地图")}</span>
  );
}
type Preview =
  | { kind: "history"; entry: LibraryHistoryEntry }
  | {
      kind: "import";
      content: string;
      summary: ResearchLibrarySummary;
      filename: string;
    };

export default function ResearchLibraryStorage({
  library,
  section,
  onBusyChange,
}: {
  library: Library;
  section: SettingsSection;
  onBusyChange: (busy: boolean) => void;
}) {
  useLocale();
  const { controller, autosave } = library;
  const { profile } = useLibraryWorkspace();
  const [directory, setDirectory] = useState(library.directory ?? "");
  const [inspection, setInspection] = useState<LibraryInspection | null>(null);
  const [history, setHistory] = useState<LibraryHistoryEntry[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [confirmUpgrade, setConfirmUpgrade] = useState(false);
  const [upgrading, setUpgrading] = useState(false);
  const [backupProgress, setBackupProgress] = useState<{ loaded: number; total: number }>();
  const [objectStorage, setObjectStorage] = useState<ObjectStorageStatus>();
  const [objectStorageForm, setObjectStorageForm] = useState<ObjectStorageInput>({ endpoint: "", region: "us-east-1", bucket: "", prefix: "mewiki/attachments", forcePathStyle: false });
  const importRef = useRef<HTMLInputElement>(null);
  const busy = working || library.busy;
  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  const loadHistory = async () => setHistory(await controller.client.history());
  useEffect(() => {
    let active = true;
    void researchMediaClient.objectStorage().then(status => {
      if (!active) return;
      setObjectStorage(status);
      setObjectStorageForm(current => ({ ...current, endpoint: status.endpoint, region: status.region, bucket: status.bucket, prefix: status.prefix, forcePathStyle: status.forcePathStyle }));
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "无法读取对象存储设置。"); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let current = true;
    if (library.directory && section === "history")
      void controller.client
        .history()
        .then((items) => {
          if (current) setHistory(items);
        })
        .catch((cause) => {
          if (current)
            setError(
              cause instanceof Error ? cause.message : "无法读取历史版本。",
            );
        });
    return () => {
      current = false;
    };
  }, [controller, library.directory, section, library.storage]);
  const run = async (operation: () => Promise<void>) => {
    setWorking(true);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "资料库操作失败。");
    } finally {
      setBackupProgress(undefined);
      setWorking(false);
    }
  };
  const saveBackup = async (url: string, filename: string) => {
    const anchor = document.createElement("a");
    const source = new URL(url, location.href);
    const desktop = document.documentElement.hasAttribute("data-mewiki-backup-progress");
    const id = source.pathname.split("/").at(-1);
    if (desktop && source.protocol === "http:") source.searchParams.set("desktopBackup", "1");
    anchor.href = source.href;
    anchor.download = filename;
    if (!desktop) {
      anchor.click();
      setNotice("备份已交给浏览器下载。");
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        window.clearTimeout(startTimeout);
        window.removeEventListener("mewiki-backup-download", receive);
      };
      const receive = (event: Event) => {
        const progress = (event as CustomEvent<{ id: string; state: string; loaded: number; total: number }>).detail;
        if (progress?.id !== id) return;
        window.clearTimeout(startTimeout);
        if (progress.state === "writing") {
          setBackupProgress({ loaded: Math.max(0, progress.loaded), total: Math.max(0, progress.total) });
        } else {
          cleanup();
          if (progress.state === "complete") resolve();
          else reject(new Error("备份下载中断或已取消，请重新导出。"));
        }
      };
      const startTimeout = window.setTimeout(() => {
        cleanup();
        reject(new Error("未收到桌面下载状态，请检查下载列表。"));
      }, 30000);
      window.addEventListener("mewiki-backup-download", receive);
      anchor.click();
    });
    setNotice("备份已保存。");
  };
  const download = async () => {
    setBackupProgress({ loaded: 0, total: 0 });
    const content = await controller.exportBackup();
    const url = URL.createObjectURL(
      new Blob([content], { type: "application/json;charset=utf-8" }),
    );
    try {
      await saveBackup(url, `research-library-${new Date().toISOString().replaceAll(":", "-")}.webbench.json`);
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };
  const downloadWithMedia = async () => {
    setBackupProgress({ loaded: 0, total: 0 });
    controller.commitSettingsDrafts();
    const current = controller.getSnapshot();
    const notebook = await controller.completeNotebook();
    let archive: Blob | undefined;
    const url = current.directory
      ? await researchMediaClient.export(
          current.directory,
          notebook,
          "library",
        )
      : ((archive = await createBrowserMediaArchive(
          current.notebook,
          "library",
          undefined,
          undefined,
          profile.id,
        )),
        URL.createObjectURL(archive));
    try {
      await saveBackup(url, `research-library-${new Date().toISOString().replaceAll(":", "-")}.zip`);
    } finally {
      if (archive)
        window.setTimeout(() => {
          URL.revokeObjectURL(url);
          void releaseBrowserMediaArchive(archive!).catch(() => {});
        }, 60000);
    }
  };
  return (
    <div
      className="research-library-dialog mewiki-storage-content"
      data-testid="research-library-storage"
    >
      <section hidden={section !== "storage"} id="setting-autosave" tabIndex={-1}>
        <div className="mewiki-setting-row mewiki-setting-switch">
          <div className="research-autosave-heading">
            <label htmlFor="research-autosave-enabled"><strong>{t("笔记自动保存")}</strong></label>
            <UiInfo label={t`${t("笔记自动保存")}设置说明`}>
              <p>{t("设置停止编辑后写入本地文件的等待时间。")}</p>
              <p>{t("此设置在本机按资料库记忆。关闭后仍会保留浏览器缓存，支持 Ctrl+S 手动保存，切换资料库前也会保存。")}</p>
            </UiInfo>
          </div>
          <input type="checkbox" role="switch" id="research-autosave-enabled" aria-label={t("笔记自动保存")}
            checked={autosave.enabled} disabled={busy}
            onChange={event => controller.setAutosave({ ...autosave, enabled: event.currentTarget.checked })} />
        </div>
        <div className="mewiki-setting-row">
          <label htmlFor="research-autosave-delay"><strong>{t("自动保存间隔")}</strong></label>
          <select id="research-autosave-delay" aria-label={t("自动保存间隔")} value={autosave.delayMs}
            disabled={busy || !autosave.enabled}
            onChange={event => controller.setAutosave({ ...autosave, delayMs: Number(event.currentTarget.value) })}>
            {autosaveDelays.map(delay => <option key={delay} value={delay}>{t`${delay / 1000} 秒`}</option>)}
          </select>
        </div>
      </section>
      <section className="research-storage-section" hidden={section !== "storage"} id="setting-storage" tabIndex={-1}>
        <div className="research-storage-heading">
          <FolderOpen size={17} />
          <h3>{library.directory ? t("本地资料库") : t("浏览器保存")}</h3>
        </div>
        <p>
          {library.directory
            ? autosave.enabled
              ? t("基础理论、研究记录、符号词典、标签、公式关联与理论地图统一保存。编辑后自动写入本地文件。")
              : t("基础理论、研究记录、符号词典、标签、公式关联与理论地图统一保存。按 Ctrl+S 可写入本地文件。")
            : t("当前资料暂存于此浏览器。设置本地目录后，笔记与附件可迁移到资料库文件夹。")}</p>
        <small>
          {library.directory
            ? t("附件原件保存在当前资料库的 assets 文件夹中，单文件不超过 1 GB。")
            : t("附件暂存于当前浏览器，单文件不超过 100 MB。")}
        </small>
        {library.directory && (
          <div className="research-storage-location">
            <strong>{t("当前保存目录")}</strong>
            <code>{library.directory}</code>
            <small>{library.storage === "sqlite" ? "SQLite · " + SQLITE_LIBRARY_FILENAME : library.storage === "json" ? "JSON · " + RESEARCH_LIBRARY_FILENAME : ""}
              {library.bytes !== undefined && ` · ${(library.bytes / 1048576).toFixed(2)} MiB`}
              {library.elapsedMs !== undefined && <> · {t("上次写入")} {library.elapsedMs} ms</>}
            </small>
            {library.storage === "json" && <div className="research-storage-upgrade">
              {confirmUpgrade ? <>
                <p>{t("请先关闭此库的其他窗口。校验笔记和附件后切换到 SQLite，原 JSON 文件保留为升级前的副本。")}</p>
                <div className="research-storage-action-row">
                  <button type="button" disabled={busy} onClick={() => setConfirmUpgrade(false)}>{t("取消")}</button>
                  <button type="button" className="research-storage-primary" disabled={busy || library.status !== "saved" && library.status !== "pending"}
                    onClick={() => void run(async () => {
                      setUpgrading(true);
                      try {
                        const current = controller.getSnapshot();
                        if (current.directory) await researchMediaClient.ensureManualAssets(current.directory,current.notebook);
                        await controller.upgrade();
                        setConfirmUpgrade(false);
                        setNotice(t("已升级到 SQLite，原 JSON 文件已保留。"));
                      } finally { setUpgrading(false); }
                    })}>{upgrading ? t("正在校验并升级…") : t("确认升级")}</button>
                </div>
              </> : <button type="button" className="research-storage-primary" disabled={busy} onClick={() => setConfirmUpgrade(true)}>{t("升级到 SQLite")}</button>}
            </div>}
          </div>
        )}
        <p className={`research-storage-current-status is-${library.status}`}>
          {librarySaveLabel(library)}
        </p>
        <section className="research-object-storage" aria-labelledby="research-object-storage-heading">
          <div className="research-storage-heading"><h3 id="research-object-storage-heading">{t("自定义 S3 兼容存储桶")}</h3><span role="status">{objectStorage?.enabled ? t("已启用") : t("未启用")}</span></div>
          <p>{t("附件由本机服务端通过 HTTPS 连接对象存储；凭据保存在本机设置中，不写入笔记或备份。")}</p>
          <div className="research-object-storage-grid">
            <label>{t("S3 Endpoint")}<input aria-label={t("S3 Endpoint")} value={objectStorageForm.endpoint} disabled={busy} placeholder="https://s3.example.com" onChange={event => setObjectStorageForm(current => ({ ...current, endpoint: event.target.value }))} /></label>
            <label>{t("区域")}<input aria-label={t("区域")} value={objectStorageForm.region} disabled={busy} onChange={event => setObjectStorageForm(current => ({ ...current, region: event.target.value }))} /></label>
            <label>{t("存储桶名称")}<input aria-label={t("存储桶名称")} value={objectStorageForm.bucket} disabled={busy} onChange={event => setObjectStorageForm(current => ({ ...current, bucket: event.target.value }))} /></label>
            <label>{t("对象前缀")}<input aria-label={t("对象前缀")} value={objectStorageForm.prefix} disabled={busy} onChange={event => setObjectStorageForm(current => ({ ...current, prefix: event.target.value }))} /></label>
            <label>{t("Access Key ID")}<input aria-label={t("Access Key ID")} autoComplete="off" value={objectStorageForm.accessKeyId ?? ""} disabled={busy} placeholder={objectStorage?.hasCredentials ? t("已保存，留空保持不变") : ""} onChange={event => setObjectStorageForm(current => ({ ...current, accessKeyId: event.target.value }))} /></label>
            <label>{t("Secret Access Key")}<input aria-label={t("Secret Access Key")} type="password" autoComplete="new-password" value={objectStorageForm.secretAccessKey ?? ""} disabled={busy} placeholder={objectStorage?.hasCredentials ? t("已保存，留空保持不变") : ""} onChange={event => setObjectStorageForm(current => ({ ...current, secretAccessKey: event.target.value }))} /></label>
          </div>
          <label className="research-object-storage-path-style"><input type="checkbox" checked={objectStorageForm.forcePathStyle} disabled={busy} onChange={event => setObjectStorageForm(current => ({ ...current, forcePathStyle: event.target.checked }))} />{t("使用路径式桶地址")}</label>
          <div className="research-storage-action-row">
            <button type="button" disabled={busy || !objectStorageForm.endpoint || !objectStorageForm.bucket || !objectStorage?.hasCredentials && (!objectStorageForm.accessKeyId || !objectStorageForm.secretAccessKey)} onClick={() => void run(async () => { await researchMediaClient.testObjectStorage(objectStorageForm); setNotice(t("对象存储读写检查通过。")); })}>{t("测试连接")}</button>
            <button type="button" className="research-storage-primary" disabled={busy || !objectStorageForm.endpoint || !objectStorageForm.bucket || !objectStorage?.hasCredentials && (!objectStorageForm.accessKeyId || !objectStorageForm.secretAccessKey)} onClick={() => void run(async () => { setObjectStorage(await researchMediaClient.saveObjectStorage(objectStorageForm)); setObjectStorageForm(current => ({ ...current, accessKeyId: "", secretAccessKey: "" })); setNotice(t("对象存储设置已保存。")); })}>{t("保存对象存储")}</button>
            {objectStorage?.enabled && <button type="button" disabled={busy} onClick={() => void run(async () => { setObjectStorage(await researchMediaClient.saveObjectStorage(null)); setObjectStorageForm(current => ({ ...current, accessKeyId: "", secretAccessKey: "" })); setNotice(t("已关闭自定义对象存储。")); })}>{t("关闭对象存储")}</button>}
            {objectStorage?.enabled && <button type="button" disabled={busy || !library.directory} onClick={() => void run(async () => { const result = await researchMediaClient.syncObjectStorage(library.directory!); setNotice(t`对象存储同步完成，检查 ${result.total} 个附件，上传 ${result.uploaded} 个。`); })}>{t("同步此资料库附件到云端")}</button>}
          </div>
          {!library.directory && <small>{t("请先连接本地资料库，再上传附件到自定义云端存储。")}</small>}
        </section>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              setInspection(await controller.client.inspect(directory));
            });
          }}
        >
          <label htmlFor="research-storage-directory">{t("本地保存路径")}</label>
          <div className="research-storage-path-row">
            <input
              id="research-storage-directory"
              value={directory}
              disabled={busy}
              placeholder={t("例如 D:\\Research\\Notebook")}
              onChange={(event) => {
                setDirectory(event.target.value);
                setInspection(null);
              }}
            />
            <button type="submit" disabled={busy || !directory.trim()}>
              {t("检查路径")}</button>
          </div>
        </form>
        {inspection && (
          <div className="research-storage-path-preview">
            <strong>
              {inspection.exists ? t("此目录已有资料库") : t("此目录将创建新资料库")} · {inspection.storage === "json" ? "JSON" : "SQLite"}
            </strong>
            <code>{inspection.directory}</code>
            {inspection.summary && (
              <>
                <Counts value={inspection.summary} />
                <small>{t("上次保存：")}{date(inspection.summary.savedAt)}</small>
              </>
            )}
            <p>
              {inspection.exists
                ? t("打开后读取此目录内容，当前页面内容会先保存为独立备份。")
                : t("先备份浏览器原始数据，再写入完整资料库并回读校验。")}
            </p>
            <button
              type="button"
              className="research-storage-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await controller.connect(
                    inspection.directory,
                    inspection.exists ? "open" : "create",
                  );
                  setInspection(null);
                  setDirectory(controller.getSnapshot().directory ?? "");
                  await loadHistory();
                  setNotice("已连接本地资料库。");
                })
              }
            >
              <Check size={15} />
              {inspection.exists ? t("打开此目录资料库") : t("迁移到此目录")}
            </button>
          </div>
        )}
        {(library.status === "error" || library.status === "conflict") && (
          <div className="research-storage-action-row">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await controller.retry();
                  await loadHistory();
                })
              }
            >
              <RefreshCw size={15} />
              {t("重试本地保存")}</button>
            {library.directory && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await controller.reloadLocal();
                    setPreview(null);
                    await loadHistory();
                    setNotice("已读取本地版本，原页面内容已保留为独立备份。");
                  })
                }
              >
                {t("保留副本并读取本地版本")}</button>
            )}
          </div>
        )}
      </section>
      <section className="research-storage-section" hidden={section !== "backup"} id="setting-backup" tabIndex={-1}>
        <div className="research-storage-heading">
          <Download size={17} />
          <h3>{t("完整备份与恢复")}</h3>
        </div>
        <p>
          {library.storage === "sqlite" ? t("JSON 和含附件 ZIP 保存当前内容。要保留 SQLite 历史和本地 AI 对话，请退出觅维后复制整个资料库目录。") : t("迁移电脑请使用含附件备份，或复制整个资料库文件夹。原有 JSON 备份保存笔记与附件引用。")}</p>
        <div className="research-storage-action-row">
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(downloadWithMedia)}
          >
            <Download size={15} />
            {t("导出含附件备份")}</button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(download)}
          >
            <Download size={15} />
            {t("导出完整备份")}</button>
          <button
            type="button"
            disabled={busy || !library.directory}
            onClick={() => importRef.current?.click()}
          >
            <Upload size={15} />
            {t("恢复完整备份")}</button>
        </div>
        {!library.directory && (
          <small>{t("先设置本地保存路径，即可将完整备份恢复到该目录。")}</small>
        )}
        <input
          ref={importRef}
          type="file"
          hidden
          accept=".webbench.json,.json,.zip,application/json,application/zip"
          aria-label={t("选择完整资料库备份")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file)
              void run(async () => {
                let content: string;
                const signature = new Uint8Array(
                  await file.slice(0, 4).arrayBuffer(),
                );
                const isZip =
                  file.name.toLowerCase().endsWith(".zip") ||
                  file.type === "application/zip" ||
                  (signature[0] === 0x50 && signature[1] === 0x4b);
                if (isZip) {
                  if (!library.directory)
                    throw new Error("请先设置本地资料库，再恢复含附件备份。");
                  content = (
                    await researchMediaClient.importArchive(
                      library.directory,
                      file,
                    )
                  ).content;
                } else {
                  if (file.size > 256 * 1024 * 1024)
                    throw new Error(
                      "JSON 备份超过 256 MiB，请保留完整资料库目录。",
                    );
                  content = await file.text();
                }
                const parsed = await parseResearchLibraryFile(content);
                setPreview({
                  kind: "import",
                  content,
                  filename: file.name,
                  summary: researchLibrarySummary(parsed),
                });
              });
          }}
        />
      </section>
      <section className="research-storage-section" hidden={section !== "history"} id="setting-history" tabIndex={-1}>
        <div className="research-storage-heading">
          <History size={17} />
          <h3>{t("历史版本")}</h3>
          <button
            type="button"
            data-ui="icon-action"
            aria-label={t("刷新历史版本")}
            title={t("刷新历史版本")}
            disabled={busy || !library.directory}
            onClick={() => void run(loadHistory)}
          >
            <RefreshCw size={15} />
          </button>
        </div>
        <p>
          {library.storage === "sqlite" ? t("SQLite 保留最近 30 个历史版本。升级前已有的历史文件也可在这里恢复。") : t("保留最近 30 个已通过校验的历史版本。首次迁移与恢复前的独立备份位于 migration-backups，可通过“恢复完整备份”打开。")}</p>
        {history.length ? (
          <ol className="research-storage-history">
            {history.map((entry) => (
              <li key={entry.filename}>
                <div>
                  <strong>{date(entry.savedAt)}</strong>
                  <Counts value={entry} />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={t`预览历史版本 ${entry.savedAt}`}
                  onClick={() => {
                    setPreview({ kind: "history", entry });
                    setError("");
                    setNotice("");
                  }}
                >
                  {t("预览恢复")}</button>
              </li>
            ))}
          </ol>
        ) : (
          <small>
            {library.directory
              ? t("暂无历史版本，后续保存会自动保留旧版本。")
              : t("设置保存路径后启用历史备份。")}
          </small>
        )}
      </section>
      {preview && (section === "backup" || section === "history") && (
        <section
          className="research-storage-restore-preview"
          aria-label={t("恢复预览")}
        >
          <h3>{t("恢复预览")}</h3>
          <strong>
            {preview.kind === "import"
              ? preview.filename
              : date(preview.entry.savedAt)}
          </strong>
          <Counts
            value={preview.kind === "import" ? preview.summary : preview.entry}
          />
          <p>
            {library.storage === "sqlite" ? t("将恢复整个资料库。当前版本保留在历史版本中。") : t("将恢复整个资料库。当前文件保留为历史版本，当前页面内容另存为恢复前备份。")}</p>
          <div className="research-storage-action-row">
            <button
              type="button"
              disabled={busy}
              onClick={() => setPreview(null)}
            >
              {t("取消恢复")}</button>
            <button
              type="button"
              className="research-storage-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (preview.kind === "import")
                    await controller.importBackup(preview.content);
                  else await controller.restore(preview.entry.filename);
                  setPreview(null);
                  await loadHistory();
                  setNotice("已恢复资料库，原版本已保留。");
                })
              }
            >
              {t("确认恢复此版本")}</button>
          </div>
        </section>
      )}
      {backupProgress ? (
        <div className="research-storage-backup-progress">
          <progress aria-label={t("备份导出进度")} max={backupProgress.total || undefined}
            value={backupProgress.total ? Math.min(backupProgress.loaded, backupProgress.total) : undefined} />
          <p role="status">{backupProgress.total
            ? t`正在保存备份 ${Math.floor(Math.min(backupProgress.loaded / backupProgress.total, 0.999) * 100)}%`
            : backupProgress.loaded
              ? t`正在保存备份，已写入 ${(backupProgress.loaded / 1048576).toFixed(1)} MiB`
              : t("正在准备备份…")}</p>
        </div>
      ) : busy && <p role="status">{t("正在校验并保存资料库，请稍候…")}</p>}
      {(error || library.error || library.cacheError) && (
        <p className="research-storage-error" role="alert">
          {localizeError(error || library.error || library.cacheError)}
        </p>
      )}
      {notice && (
        <p className="research-storage-notice" role="status">
          {notice === "已连接本地资料库。" && autosave.enabled ? t("本地自动保存已启用") : localizeError(notice)}
        </p>
      )}
    </div>
  );
}
