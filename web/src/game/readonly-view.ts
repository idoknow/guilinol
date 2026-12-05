// GameState contains plain objects and arrays. Keep nested views stable across
// notifications so subscribers can still compare unchanged slices by identity.
export function createReadonlyView(owner: string) {
  const views = new WeakMap<object, object>()
  function reject(key: PropertyKey): never {
    const message = `[ownership] ${owner}.${String(key)} 只读，请通过拥有者的命令修改`
    console.warn(message)
    throw new TypeError(message)
  }
  function view<T extends object>(value: T): Readonly<T> {
    const existing = views.get(value)
    if (existing) return existing as Readonly<T>
    const proxy = new Proxy(value, {
      get(target, key, receiver) {
        const item = Reflect.get(target, key, receiver)
        return item !== null && typeof item === 'object' ? view(item) : item
      },
      set: (_, key) => reject(key),
      deleteProperty: (_, key) => reject(key),
      defineProperty: (_, key) => reject(key),
      setPrototypeOf: () => reject('prototype'),
      preventExtensions: () => reject('preventExtensions'),
    })
    views.set(value, proxy)
    return proxy
  }
  return view
}
