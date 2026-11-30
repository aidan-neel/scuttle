export const DESIGN_GUIDES: Readonly<Record<string, string>> = {
  workflow: [
    "Scuttle Design Canvas workflow:",
    "1. Call scuttle_design_create_file for new work, or scuttle_design_get_basic_info to inspect an existing file's pages, tokens, artboards, and openCommentCount.",
    "2. When openCommentCount is above 0, read the feedback with scuttle_design_list_comments and close what you address with scuttle_design_resolve_comment.",
    "3. Create pages (scuttle_design_create_page), tokens (scuttle_design_create_tokens), and artboards (scuttle_design_create_artboard; auto-laid out side-by-side +80px). Set fitContent: true for boards whose height should follow their content.",
    "4. Build incrementally: add one visual section per scuttle_design_write_html call. It returns the node tree with IDs.",
    "5. Inspect rendered output with scuttle_design_get_screenshot and scuttle_design_get_computed_styles. If a board is clipped, the wrong size, or has stale CSS, change it with scuttle_design_update_artboard.",
    "6. Only fonts installed on this machine or linked from the artboard CSS render. Hover and focus are not simulated, so draw each state as its own node or class.",
    "7. Export 2x PNGs (scuttle_design_export) or React JSX plus CSS (scuttle_design_get_jsx), then call scuttle_design_finish_working_on_nodes when done.",
  ].join("\n"),
  "mobile-status-bar":
    "Mobile (390x844): reserve 44-54px top status bar + 34px bottom home indicator; keep body >= 14px and tap targets >= 44px.",
};

export const DESIGN_GUIDE_TOPICS = Object.keys(DESIGN_GUIDES);
