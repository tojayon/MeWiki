export class ResearchLibraryError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export const staleRevision = () =>
  new ResearchLibraryError(
    "本地资料库已有新版本，当前修改尚未写入。请先导出当前修改，再读取本地版本。",
    409,
  );
