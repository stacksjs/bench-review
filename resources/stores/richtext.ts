import { defineStore, state } from '@stacksjs/stx'

export interface RichTextEditorHandle {
  /** Replace the editor's content, and report it as a change. */
  setContent: (html: string) => void
  /** The editor's content right now, as HTML. */
  html: () => string
  /** False once the editor has left the page. */
  isMounted: () => boolean
  /** Wipe any persisted local compose draft for the active editor. */
  clearDraft?: () => void
}

/**
 * The rich text editor on the page, for the form that includes it.
 *
 * Bench/RichTextEditor puts its handle here when it mounts and clears it
 * when it is destroyed. A form that has content for the editor (an article
 * being edited, a draft saved on the server) watches `editor` from an
 * effect, so it does not matter whether the editor or the content arrives
 * first, and the form never has to look the editor up in the DOM.
 *
 * The order really does vary: with the judge in the URL the editor mounts
 * before the form is listening, and on /review it mounts after the form,
 * once a judge is picked.
 */
defineStore('richtext', () => {
  const editor = state<RichTextEditorHandle | null>(null)

  function reset(): void {
    try {
      editor()?.clearDraft?.()
    }
    catch {}
  }

  return { editor, reset }
})
