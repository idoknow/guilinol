import type * as THREE from 'three'

const noop = () => {}

/** Freeze static scene subtrees after placement so renderer.render skips per-frame matrix traversal. */
export function freezeStatic<T extends THREE.Object3D>(root: T): T {
  root.updateMatrixWorld(true)
  root.traverse(node => {
    node.matrixAutoUpdate = false
    node.matrixWorldAutoUpdate = false
  })
  root.updateMatrixWorld = noop
  return root
}

/**
 * Skip a toggled subtree's matrix traversal while it is hidden. three's updateMatrixWorld ignores `visible`,
 * so hidden props were still composed and multiplied node by node every frame. On the first visible frame the
 * root recomputes and forces its whole subtree, so drawing and raycasts see fresh matrices again.
 * Only for roots nobody reads `matrixWorld` from while hidden (getWorldPosition / Box3 use updateWorldMatrix).
 */
export function skipWhileHidden(root: THREE.Object3D): () => void {
  const own = root.updateMatrixWorld
  root.updateMatrixWorld = function (this: THREE.Object3D, force?: boolean) {
    if (this.visible) own.call(this, force)
  }
  return () => {
    root.updateMatrixWorld = own
  }
}
