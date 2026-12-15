declare module 's3rver' {
  class S3rver {
    constructor(options: {
      port: number;
      address: string;
      silent: boolean;
      directory: string;
      resetOnClose: boolean;
      vhostBuckets: boolean;
      allowMismatchedSignatures: boolean;
      configureBuckets: Array<{ name: string }>;
    });
    run(): Promise<{ port: number; address: string } | string | null>;
    close(): Promise<void>;
  }
  export = S3rver;
}
