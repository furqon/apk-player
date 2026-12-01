declare module "app-info-parser" {
  export interface ApkIntentFilter {
    actions?: Array<{ name?: string }>;
    categories?: Array<{ name?: string }>;
  }

  export interface ApkActivity {
    name?: string;
    intentFilters?: ApkIntentFilter[];
  }

  export interface ApkManifest {
    package?: string;
    versionCode?: number;
    versionName?: string;
    usesSdk?: { minSdkVersion?: number; targetSdkVersion?: number };
    usesPermissions?: Array<{ name?: string }>;
    application?: {
      label?: string[];
      icon?: string[];
      activities?: ApkActivity[];
    };
  }

  export default class ApkParser {
    constructor(filePath: string);
    parse(): Promise<ApkManifest>;
  }
}
