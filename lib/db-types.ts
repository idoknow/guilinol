// 数据库与对象存储适配接口（生产由 server/postgres.mjs 与 server/bucket.mjs 实现）。

export interface SqlResult<T = Record<string, unknown>> {
  results: T[]
  meta: {changes: number}
}

export interface SqlStatement {
  bind(...values: unknown[]): SqlStatement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<SqlResult<T>>
  run(): Promise<SqlResult>
}

export interface SqlDatabase {
  prepare(sql: string): SqlStatement
  batch(statements: SqlStatement[]): Promise<SqlResult[]>
}

export interface ObjectBody {
  body: ReadableStream | null
  size?: number
  httpMetadata?: {contentType?: string}
  arrayBuffer?(): Promise<ArrayBuffer>
}

export interface ObjectBucket {
  get(key: string): Promise<ObjectBody | null>
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string | ReadableStream,
    options?: {httpMetadata?: {contentType?: string}},
  ): Promise<unknown>
  delete(key: string | string[]): Promise<unknown>
}

export type ApiHandler<E> = (context: {
  request: Request
  env: E
  waitUntil?: (promise: Promise<unknown>) => void
}) => Promise<Response>
