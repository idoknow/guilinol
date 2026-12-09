import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3'

/** 流式写入的兜底上限：调用方应先按自己的限额读好字节再 put，这里只防有人把无上限的流直接传进来。 */
export const MAX_STREAM_PUT_BYTES = 32 * 1024 * 1024

export async function streamBytes(stream, cap = MAX_STREAM_PUT_BYTES) {
  const reader = stream.getReader(), chunks = []
  let size = 0
  try {
    while (true) {
      const {done, value} = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > cap) {
        await reader.cancel()
        throw Object.assign(new Error(`bucket put stream exceeds ${cap} bytes`), {code: 'too_large'})
      }
      chunks.push(value)
    }
  } finally {reader.releaseLock()}
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.byteLength}
  return bytes
}

/**
 * 桶的用量快照（运维用）：对象数、总字节、按前缀分组的前几项。
 * 只读，且只列元数据，不取对象内容；超过 limit 就停下并标记 truncated，
 * 免得一个满桶把一次 MCP 调用变成几分钟的翻页。
 */
export async function bucketStats(endpoint, Bucket = 'glol-feedback', {prefix = '', limit = 20000} = {}) {
  const client = new S3Client({endpoint, region: 'us-east-1', forcePathStyle: true})
  const byPrefix = new Map()
  let token, objects = 0, bytes = 0, truncated = false
  do {
    const page = await client.send(
      new ListObjectsV2Command({Bucket, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000}),
    )
    for (const item of page.Contents ?? []) {
      objects += 1
      bytes += item.Size ?? 0
      const key = String(item.Key ?? '')
      const head = key.split('/').slice(0, 2).join('/')
      const slot = byPrefix.get(head) ?? {objects: 0, bytes: 0}
      slot.objects += 1
      slot.bytes += item.Size ?? 0
      byPrefix.set(head, slot)
      if (objects >= limit) {
        truncated = true
        break
      }
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined
  } while (token && !truncated)
  return {
    bucket: Bucket,
    prefix: prefix || null,
    objects,
    bytes,
    truncated,
    prefixes: [...byPrefix]
      .sort((a, b) => b[1].bytes - a[1].bytes)
      .slice(0, 12)
      .map(([name, value]) => ({prefix: name, ...value})),
  }
}

export function bucket(endpoint, Bucket = 'glol-feedback') {
  const client = new S3Client({endpoint, region:'us-east-1', forcePathStyle:true})
  return {
    async get(Key) {
      try {const object = await client.send(new GetObjectCommand({Bucket, Key})); return {body: object.Body.transformToWebStream()}}
      catch (error) {if (error.$metadata?.httpStatusCode === 404) return null; throw error}
    },
    async put(Key, data) {
      const Body = data instanceof ReadableStream ? await streamBytes(data) : data instanceof Uint8Array ? data : new Uint8Array(data)
      await client.send(new PutObjectCommand({Bucket, Key, Body}))
    },
    async delete(keys) {for (const Key of [].concat(keys)) await client.send(new DeleteObjectCommand({Bucket, Key}))}
  }
}
