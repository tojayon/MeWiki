export interface ObjectStorageConfiguration {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  forcePathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
}

export type ObjectStorageInput = Omit<ObjectStorageConfiguration, "accessKeyId" | "secretAccessKey"> & {
  accessKeyId?: string;
  secretAccessKey?: string;
};

export interface ObjectStorageStatus extends Omit<ObjectStorageConfiguration, "accessKeyId" | "secretAccessKey"> {
  enabled: boolean;
  hasCredentials: boolean;
}
