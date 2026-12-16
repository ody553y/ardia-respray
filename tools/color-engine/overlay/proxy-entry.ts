// Respray's MAIN-world helper: Dark Reader's stylesheet proxy (MV3 path). It reports rules the page adds from script
// (insertRule, replaceSync, adopted sheets, CSS-in-JS) to the engine through DOM events, and unhooks on cleanup.
import './inject/dynamic-theme/mv3-proxy';
