/**
 * Feedback uploads that sit next to the photos (docs/feedback.md, docs/replay.md):
 * - the game view shot (`PUT /api/feedback/:id/view-shot`);
 * - the input recording of the last ~60 s (`PUT /api/feedback/:id/replay`, IDOK-1133). Only for game-bug reports and only
 *   when the player turned the「附带录制」switch on; the choice is remembered on this device. Typed text is never in the
 *   recording, other players are not in it. Upload failures never block the report.
 */
import {BUG, type FeedbackView} from '../../../lib/feedback-contract'
import {exportRecentRecording} from '../sim/replay-host'
import {jsonError} from '../lib/json'

const PREF = 'glol.feedback.replay'
/** Same as REPLAY_MAX_BYTES in lib/feedback-contract.ts (the server's limit); kept local so this file builds against an older lib. */
const REPLAY_MAX_BYTES = 1048576

/** 「附带录制」switch, styled like「附带位置」; shown only for game-bug reports. */
export function replaySwitch() {
  const label = document.createElement('label'),
    input = document.createElement('input'),
    text = document.createElement('span')
  label.className = 'fb-place fb-replay'
  text.textContent = '附带录制'
  input.type = 'checkbox'
  input.setAttribute('role', 'switch')
  try {
    input.checked = localStorage.getItem(PREF) === '1'
  } catch {
    /* storage blocked: stays off */
  }
  input.onchange = () => {
    try {
      localStorage.setItem(PREF, input.checked ? '1' : '0')
    } catch {
      /* ignore */
    }
  }
  label.title = '附带最近 60 秒的操作录制，开发者可以按你的操作重放问题；不含打字内容和其他玩家'
  label.append(input, text)
  label.hidden = true
  return {
    label,
    /** Show the switch for this report kind. */
    sync(kind: string, isNew: boolean) {
      label.hidden = !isNew || kind !== BUG
    },
    get wanted() {
      return !label.hidden && input.checked
    },
  }
}

/** Gzip and upload the recent recording; false when there is none, it is too large, or the upload failed. */
export async function uploadReplay(id: string): Promise<boolean> {
  try {
    const file = exportRecentRecording()
    if (!file?.frames.length || typeof CompressionStream === 'undefined') return false
    const body = await new Response(
      new Blob([JSON.stringify(file)]).stream().pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer()
    if (body.byteLength > REPLAY_MAX_BYTES) return false
    const response = await fetch(`/api/feedback/${id}/replay`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/gzip'},
      body,
    })
    if (!response.ok) throw Error(await jsonError(response))
    return true
  } catch (error) {
    console.warn('[feedback] recording not attached', error)
    return false
  }
}

/** Upload the game view shot; the view JSON goes in an ASCII-only header. */
export async function uploadViewShot(id: string, view: FeedbackView, shot: Blob) {
  const response = await fetch(`/api/feedback/${id}/view-shot`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'image/jpeg',
      'X-Feedback-View': JSON.stringify(view).replace(
        /[^\x20-\x7e]/g,
        char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
      ),
    },
    body: shot,
  })
  if (!response.ok) throw Error(await jsonError(response))
}
