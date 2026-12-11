import { defineStore, state } from '@stacksjs/stx'

export interface ConfirmOptions {
  /** Heading. Defaults to "Are you sure?". */
  title?: string
  /** Body text. Required. */
  message: string
  /** Confirm-button label. Defaults to "Confirm". */
  confirmLabel?: string
  /** Cancel-button label. Defaults to "Cancel". */
  cancelLabel?: string
  /** Red confirm button for destructive actions (delete, etc.). */
  danger?: boolean
}

export interface PromptOptions extends ConfirmOptions {
  /** Input placeholder text. */
  placeholder?: string
  /** Initial input value. */
  initialValue?: string
  /** When true, require non-empty input before confirming. */
  required?: boolean
  /** Validation message shown when required input is empty. */
  requiredMessage?: string
}

/**
 * Promise-based confirmation & prompt dialog — the styled, accessible
 * replacement for `window.confirm()` and `window.prompt()`.
 *
 * Call sites:
 *   `if (!(await confirmStore.ask({ message: '…', danger: true }))) return`
 *   `const note = await confirmStore.prompt({ title: '…', message: '…', required: true })`
 */
defineStore('confirm', () => {
  const open = state<boolean>(false)
  const title = state<string>('Are you sure?')
  const message = state<string>('')
  const confirmLabel = state<string>('Confirm')
  const cancelLabel = state<string>('Cancel')
  const danger = state<boolean>(false)

  // Prompt-mode fields (hidden during plain `ask()` confirmations).
  const promptMode = state<boolean>(false)
  const inputValue = state<string>('')
  const inputPlaceholder = state<string>('')
  const inputRequired = state<boolean>(false)
  const inputRequiredMessage = state<string>('Please enter a reason.')
  const inputError = state<string>('')

  // eslint-disable-next-line pickier/no-unused-vars -- param name documents the callback shape
  let boolResolver: ((ok: boolean) => void) | null = null
  // eslint-disable-next-line pickier/no-unused-vars -- param name documents the callback shape
  let promptResolver: ((value: string | null) => void) | null = null

  function settlePendingAsCancelled(): void {
    const br = boolResolver
    const pr = promptResolver
    boolResolver = null
    promptResolver = null
    if (br) br(false)
    if (pr) pr(null)
  }

  function ask(opts: ConfirmOptions): Promise<boolean> {
    settlePendingAsCancelled()
    promptMode.set(false)
    inputValue.set('')
    inputPlaceholder.set('')
    inputRequired.set(false)
    inputError.set('')
    title.set(opts.title ?? 'Are you sure?')
    message.set(opts.message)
    confirmLabel.set(opts.confirmLabel ?? 'Confirm')
    cancelLabel.set(opts.cancelLabel ?? 'Cancel')
    danger.set(opts.danger ?? false)
    open.set(true)
    return new Promise<boolean>((resolve) => {
      boolResolver = resolve
    })
  }

  function prompt(opts: PromptOptions): Promise<string | null> {
    settlePendingAsCancelled()
    promptMode.set(true)
    inputValue.set(opts.initialValue ?? '')
    inputPlaceholder.set(opts.placeholder ?? '')
    inputRequired.set(opts.required === true)
    inputRequiredMessage.set(opts.requiredMessage ?? 'Please enter a reason.')
    inputError.set('')
    title.set(opts.title ?? 'Enter details')
    message.set(opts.message)
    confirmLabel.set(opts.confirmLabel ?? 'Confirm')
    cancelLabel.set(opts.cancelLabel ?? 'Cancel')
    danger.set(opts.danger ?? false)
    open.set(true)
    return new Promise<string | null>((resolve) => {
      promptResolver = resolve
    })
  }

  function accept(): void {
    if (promptMode()) {
      const value = inputValue().trim()
      if (inputRequired() && !value) {
        inputError.set(inputRequiredMessage())
        return
      }
      open.set(false)
      const pr = promptResolver
      promptResolver = null
      if (pr) pr(value)
      return
    }
    open.set(false)
    const br = boolResolver
    boolResolver = null
    if (br) br(true)
  }

  function dismiss(): void {
    open.set(false)
    inputError.set('')
    settlePendingAsCancelled()
  }

  return {
    open,
    title,
    message,
    confirmLabel,
    cancelLabel,
    danger,
    promptMode,
    inputValue,
    inputPlaceholder,
    inputError,
    ask,
    prompt,
    accept,
    dismiss,
  }
})
