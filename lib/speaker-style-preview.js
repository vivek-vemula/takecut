'use strict'
const {createSpeakerCaptionStylePlan,applySpeakerCaptionStylePlan}=require('./speaker-caption-style')

// Keep the reviewed projection ephemeral. The ordinary project retains the
// original words; only the generated movie's editable sidecar keeps the look.
function mountSpeakerStylePreview({el,getSession,getStyle,getOutputMode,getFonts,getProtectedIds=()=>[],
  repaint,getWords=()=>getSession()?.words}) {
  const preview=el('speakerPreviewStyle'), apply=el('speakerUseStyle')
  const output=el('speakerStyleStatus'), clear=el('speakerClearStyle')
  if (!preview || !apply || !output || !clear) return {reset(){},forPublish:words=>words,forPreview:words=>words}
  let plan
  function config() {
    return {scope:getSession(),style:getStyle(),outputMode:getOutputMode(),availableFontFamilies:getFonts(),
      protectedSourceIds:getProtectedIds()}
  }
  function reset() {
    plan=null
    apply.checked=false
    apply.disabled=true
    output.textContent='Choose a Kinetic preset and Rendered MOV. Confirm speaker turns and add label styles first.'
  }
  function project(words) {
    if(!plan) throw new Error('Preview the current speaker styles again before publishing.')
    const options=config()
    return applySpeakerCaptionStylePlan(words,options.scope?.speakerTurns,plan,{...options,approved:true}).words
  }
  function forPreview(words) {
    if(!plan) return words
    try {return project(words)} catch (error) {
      plan=null
      apply.disabled=true
      output.textContent=error.message+' Preview again or clear speaker styles.'
      return words
    }
  }
  function forPublish(words) {return apply.checked ? project(words) : words}
  preview.onclick=()=>{
    reset()
    try {
      const options=config(), ledger=options.scope?.speakerTurns
      if(!ledger) throw new Error('Open and confirm speaker turns before previewing their styles.')
      const review=createSpeakerCaptionStylePlan(getWords(),ledger,options)
      if(!review.allowed) throw new Error(review.blockers.map(b=>b.message).join(' '))
      const skipped=Object.values(review.skipped).reduce((sum,n)=>sum+n,0)
      plan=review
      apply.disabled=false
      output.textContent='Preview: '+plan.entries.length+' styled words, '+skipped+' unchanged. '+
        plan.warnings.map(w=>w.message).join(' ')+' Enable the MOV option below to render this look.'
    } catch(error) {output.textContent=error.message}
    repaint()
  }
  apply.onchange=()=>{
    if(apply.checked) {
      try {project(getWords())} catch(error) {output.textContent=error.message+' Preview again.';apply.disabled=true}
    }
    repaint()
  }
  clear.onclick=()=>{reset();repaint()}
  reset()
  return {reset,forPreview,forPublish}
}
module.exports={mountSpeakerStylePreview}
