import type { ApplicationMenuItemConfig } from "electrobun/bun";

const DIVIDER: ApplicationMenuItemConfig = { type: "divider" };

export const buildMacApplicationMenu = (appName: string): ApplicationMenuItemConfig[] => [
  {
    label: appName,
    submenu: [
      { role: "about", label: `About ${appName}` },
      DIVIDER,
      { role: "hide", label: `Hide ${appName}`, accelerator: "CommandOrControl+H" },
      { role: "hideOthers", accelerator: "CommandOrControl+Alt+H" },
      { role: "showAll" },
      DIVIDER,
      { role: "quit", label: `Quit ${appName}`, accelerator: "CommandOrControl+Q" },
    ],
  },
  {
    label: "Edit",
    submenu: [
      { role: "undo", accelerator: "CommandOrControl+Z" },
      { role: "redo", accelerator: "CommandOrControl+Shift+Z" },
      DIVIDER,
      { role: "cut", accelerator: "CommandOrControl+X" },
      { role: "copy", accelerator: "CommandOrControl+C" },
      { role: "paste", accelerator: "CommandOrControl+V" },
      { role: "selectAll", accelerator: "CommandOrControl+A" },
    ],
  },
  {
    label: "Window",
    submenu: [
      { role: "minimize", accelerator: "CommandOrControl+M" },
      { role: "zoom" },
      { role: "close", accelerator: "CommandOrControl+W" },
      DIVIDER,
      { role: "bringAllToFront" },
    ],
  },
];

export const installApplicationMenu = (options: {
  readonly platform: NodeJS.Platform;
  readonly appName: string;
  readonly setApplicationMenu: (menu: ApplicationMenuItemConfig[]) => void;
}): boolean => {
  if (options.platform !== "darwin") {
    return false;
  }
  options.setApplicationMenu(buildMacApplicationMenu(options.appName));
  return true;
};
