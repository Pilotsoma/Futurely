/**
 * The look's storage key and its boot snippet, apart from lib/uiLook.ts (client hooks) so the
 * server root layout can inline the snippet. See lib/uiLook.ts.
 */
export const UI_LOOK_KEY = 'ns_ui_look'

/** Inline, before paint: data-ui="sky" when the student chose the sky look. */
export const UI_LOOK_BOOT =
  `if(localStorage.getItem('${UI_LOOK_KEY}')==='sky')document.documentElement.setAttribute('data-ui','sky');`
