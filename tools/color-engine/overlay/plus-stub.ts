// Dark Reader's paid-tier hooks. Respray builds with __PLUS__ false, so these are never called.
const none = (..._args: unknown[]): any => undefined;
export const extendThemeDefaults = none;
export const extendThemeCacheKeys = none;
export const activateTheme = none;
export const getBackgroundPoles = none;
export const getTextPoles = none;
export const modifyBgColorExtended = none;
export const modifyFgColorExtended = none;
export const modifyLightSchemeColorExtended = none;
export const prepareExtendedOverrideSheet = none;
export const removeExtendedOverrideSheet = none;
export const setInlineStyleValue = none;
export const createExtendedStaticStyleInjector = none;
export const removeExtendedFallback = none;
export const removeExtendedStaticOverrides = none;
export const reuseStaticStyleOverrides = none;
export const updateExtendedStaticStyle = none;
