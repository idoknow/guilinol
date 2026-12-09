export const cardUrl = (uid: number) => new URL(`/id/?uid=${uid}`, location.origin).href
