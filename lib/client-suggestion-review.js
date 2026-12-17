'use strict'
const {suggestClientWords,reviewClientWordSuggestions} = require('./client-word-suggestions')

function stateFor(getState) {
  const live = getState()
  if (live?.scope == null || !Array.isArray(live.words)) return null
  return {
    scope:live.scope,words:live.words,glossary:live.glossary || [],
    protectedIndices:[...new Set(live.protectedIndices)],
    protectedSourceIds:[...new Set(live.protectedSourceIds)],
    rejectedIds:[...new Set(live.rejectedIds)],
    requireSource:live.requireSource
  }
}

function integrity(state) {
  return JSON.stringify([state.words,state.glossary,state.protectedIndices,
    state.protectedSourceIds,state.rejectedIds,state.requireSource])
}

// The editor may reconcile display-provenance metadata during commit. The
// actual transcript, timing, grouping and emphasis must still read back.
function captionValues(words) {
  return JSON.stringify(words.map(w=>[w.text,w.start,w.end,w.groupId,w.pageStart,
    w.breakAfter,w.emphasis]))
}

/** Mount a local, explicit suggestion reviewer. getState returns the active
 * editable session as {scope,words,glossary,protectedIndices,protectedSourceIds,
 * rejectedIds,requireSource}; scope is a stable token for that session.
 *
 * onCommit receives {expected,nextWords,acceptedIds,rejectedIds,decisions,
 * isCurrent}. It must call isCurrent immediately before recording one undo
 * entry and installing both words and rejected IDs as a transaction. The
 * callback is the only writer; return {ok:true} once it actually commits.
 * Call clear when switching sessions and refresh after an undo/redo.
 */
function mountClientSuggestionReview({root,doc = root?.ownerDocument,getState,onCommit,pageSize = 12} = {}) {
  if (!root || !doc || typeof getState !== 'function' || typeof onCommit !== 'function') {
    throw new Error('A transcript review mount needs a DOM root and host callbacks.')
  }
  const perPage = Number.isInteger(pageSize) ? Math.min(50,Math.max(1,pageSize)) : 12
  let disposed = false, busy = false, epoch = 0, page = 0, scope
  let suggestions = []
  const checked = new Set()

  function node(tag,text,role) {
    const el = doc.createElement(tag)
    if (text !== undefined) el.textContent = text
    if (role) el.setAttribute('data-client-review',role)
    return el
  }
  function button(text,role,click) {
    const b = node('button',text,role)
    b.type = 'button'
    b.onclick = click
    return b
  }
  function empty(el) { while (el.firstChild) el.removeChild(el.firstChild) }

  const view = node('section',undefined,'root')
  view.setAttribute('aria-label','Client caption suggestions')
  root.appendChild(view)
  const controls = node('div',undefined,'controls')
  const find = button('Find suggestions','find',()=>refresh())
  const apply = button('Apply checked','apply',()=>submit(suggestions
    .filter(s=>checked.has(s.id)).map(s=>({id:s.id,decision:'accept'}))))
  const previous = button('Previous page','previous',()=>{if (!busy && page>0) {page--;render()}})
  const next = button('Next page','next',()=>{if (!busy && (page+1)*perPage<suggestions.length) {page++;render()}})
  for (const el of [find,apply,previous,next]) controls.appendChild(el)
  view.appendChild(controls)
  const status = node('p','Find spelling and emphasis suggestions for the active transcript.','status')
  status.setAttribute('role','status')
  status.setAttribute('aria-live','polite')
  view.appendChild(status)
  const count = node('p',undefined,'count')
  view.appendChild(count)
  const list = node('ol',undefined,'list')
  view.appendChild(list)

  function capabilities() {
    find.disabled = busy
    apply.disabled = busy || checked.size===0
    apply.textContent = checked.size ? 'Apply checked ('+checked.size+')' : 'Apply checked'
    previous.disabled = busy || page===0
    next.disabled = busy || (page+1)*perPage>=suggestions.length
    previous.hidden = next.hidden = suggestions.length<=perPage
    view.setAttribute('aria-busy',String(busy))
  }

  function render() {
    empty(list)
    capabilities()
    const from = page*perPage
    const visible = suggestions.slice(from,from+perPage)
    count.textContent = visible.length
      ? 'Showing '+(from+1)+'–'+(from+visible.length)+' of '+suggestions.length+' suggestions.'
      : ''
    for (const s of visible) {
      const row = node('li',undefined,'row')
      row.setAttribute('data-suggestion-id',s.id)
      const emphasis = s.kind === 'emphasis'
      const first = s.ranges[0], last = s.ranges[s.ranges.length-1]
      row.appendChild(node('p',(emphasis?'Emphasis':'Spelling')+' · '+s.confidence+
        ' confidence · word '+(s.index+1)+(s.index===s.endIndex?'':'–'+(s.endIndex+1))+
        ' ['+first.start+'–'+last.end+' s]','heading'))
      row.appendChild(node('p','Before: '+s.before,'before'))
      row.appendChild(node('p','After: '+s.after+(emphasis?' (emphasis only)':''),'after'))
      row.appendChild(node('p',s.reason,'reason'))

      const select = node('input',undefined,'check')
      select.type = 'checkbox'
      select.checked = checked.has(s.id)
      select.disabled = busy
      select.onchange = ()=>{
        if (busy || !suggestions.includes(s)) return
        if (select.checked) checked.add(s.id)
        else checked.delete(s.id)
        capabilities()
      }
      const label = node('label',undefined,'select')
      label.appendChild(select)
      label.appendChild(node('span','Include '+(emphasis?'emphasis':'spelling')+' for word '+(s.index+1)))
      row.appendChild(label)
      const accept = button('Accept','accept',()=>submit([{id:s.id,decision:'accept'}]))
      const reject = button('Reject','reject',()=>submit([{id:s.id,decision:'reject'}]))
      accept.disabled = reject.disabled = busy
      accept.setAttribute('aria-label','Accept '+(emphasis?'emphasis':'spelling')+' for word '+(s.index+1))
      reject.setAttribute('aria-label','Reject '+(emphasis?'emphasis':'spelling')+' for word '+(s.index+1))
      row.appendChild(accept)
      row.appendChild(reject)
      list.appendChild(row)
    }
  }

  function refresh(message = '') {
    if (disposed) return
    try {
      const current = stateFor(getState)
      if (!current) {
        suggestions = []
        checked.clear()
        scope = undefined
        page = 0
        status.textContent = 'Open a transcript to review suggestions.'
      } else {
        if (!Object.is(scope,current.scope)) {
          checked.clear()
          page = 0
          scope = current.scope
        }
        suggestions = suggestClientWords(current.words,current.glossary,current)
        const ids = new Set(suggestions.map(s=>s.id))
        for (const id of checked) if (!ids.has(id)) checked.delete(id)
        page = Math.min(page,Math.max(0,Math.ceil(suggestions.length/perPage)-1))
        status.textContent = typeof message === 'string' && message || (suggestions.length ?
          'Accept or reject a suggestion, or check several and apply only those.' :
          'No reviewable suggestions for this transcript.')
      }
    } catch {
      scope = undefined
      suggestions = []
      checked.clear()
      page = 0
      status.textContent = 'Could not read suggestions for the active transcript.'
    }
    render()
  }

  function clear() {
    if (disposed) return
    epoch++
    scope = undefined
    suggestions = []
    checked.clear()
    page = 0
    status.textContent = 'Find spelling and emphasis suggestions for the active transcript.'
    render()
  }

  async function submit(decisions) {
    if (disposed || busy || !decisions.length) return false
    let current, prepared, saved, projected
    try {
      current = stateFor(getState)
      if (!current || !Object.is(scope,current.scope)) {
        clear()
        status.textContent = 'The active transcript changed. Find suggestions again.'
        return false
      }
      prepared = reviewClientWordSuggestions(current.words,suggestions,decisions,current)
      if (!prepared.ok) {
        status.textContent = prepared.reason
        return false
      }
      // Review checks anchors and protections. Regeneration also checks the
      // project glossary and rejection list in case the decision is stale.
      const currentIds = new Set(suggestClientWords(current.words,current.glossary,current).map(x=>x.id))
      if (!decisions.every(d=>currentIds.has(d.id))) {
        status.textContent = 'The suggestion is no longer current. Find suggestions again.'
        return false
      }
      saved = integrity(current)
      projected = captionValues(prepared.words)
    } catch {
      status.textContent = 'Could not verify the current transcript. Find suggestions again.'
      return false
    }
    const token = epoch
    const isCurrent = ()=>{
      if (disposed || token!==epoch) return false
      try {
        const live = stateFor(getState)
        return !!live && Object.is(live.scope,current.scope) && live.words===current.words && integrity(live)===saved
      } catch { return false }
    }
    busy = true
    status.textContent = 'Checking and saving your selected decisions…'
    render()
    let result
    try {
      result = await onCommit({
        expected:Object.freeze({...current,rejectedIds:Object.freeze([...current.rejectedIds])}),
        nextWords:prepared.words,
        decisions:Object.freeze(decisions.map(d=>Object.freeze({...d}))),
        acceptedIds:Object.freeze(prepared.acceptedIds),
        rejectedIds:Object.freeze(prepared.rejectedIds),
        isCurrent
      })
    } catch { result = {ok:false,reason:'The editor could not save the decisions.'} }
    busy = false
    if (disposed) return false
    if (token!==epoch) {
      render()
      return false
    }
    if (result?.ok===true) {
      try {
        const actual = stateFor(getState)
        const expectedRejections = new Set([...current.rejectedIds,...prepared.rejectedIds])
        if (!actual || !Object.is(actual.scope,current.scope) || captionValues(actual.words)!==projected ||
            actual.rejectedIds.length!==expectedRejections.size ||
            !actual.rejectedIds.every(id=>expectedRejections.has(id))) {
          throw new Error('Unconfirmed result')
        }
      } catch {
        refresh('Could not verify the saved decisions. Check the transcript before retrying.')
        return false
      }
      for (const d of decisions) checked.delete(d.id)
      const a = prepared.acceptedIds.length, r = prepared.rejectedIds.length
      const message = [a ? 'Applied '+a : '',r ? 'Rejected '+r : ''].filter(Boolean).join('; ')
      refresh(message+'.')
      return true
    }
    status.textContent = typeof result?.reason === 'string' && result.reason ||
      'The editor did not confirm any changes.'
    render()
    return false
  }

  function destroy() {
    if (disposed) return
    disposed = true
    epoch++
    suggestions = []
    checked.clear()
    if (view.parentNode===root) root.removeChild(view)
  }

  render()
  return {refresh,clear,destroy}
}

module.exports = {mountClientSuggestionReview}
