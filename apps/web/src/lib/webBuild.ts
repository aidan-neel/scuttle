declare const __SCUTTLE_WEB_VERSION__: string | undefined;
declare const __SCUTTLE_WEB_BUILD_ID__: string | undefined;

export const WEB_APP_VERSION: string =
  typeof __SCUTTLE_WEB_VERSION__ === "string" ? __SCUTTLE_WEB_VERSION__ : "0.1.0";

export const WEB_APP_BUILD_ID: string =
  typeof __SCUTTLE_WEB_BUILD_ID__ === "string" ? __SCUTTLE_WEB_BUILD_ID__ : "dev";
