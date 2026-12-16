export const VIRTUAL_KEY_EVENT = "apple2ts-virtual-key"

export type VirtualKeyActivity = {
  code: string
  isDown: boolean
  key?: string
}

export const notifyVirtualKey = (code: string, isDown: boolean, key?: string) => {
  window.dispatchEvent(new CustomEvent<VirtualKeyActivity>(VIRTUAL_KEY_EVENT, {
    detail: { code, isDown, key },
  }))
}
