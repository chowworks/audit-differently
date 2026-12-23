// Shows "Please update your browser" on a browser too old to run the app (see index.html).
// Old JavaScript on purpose (no const, arrows or template strings) so it runs everywhere.
;(function () {
  var ok =
    typeof Array.prototype.at === 'function' &&
    typeof Array.prototype.findLast === 'function' &&
    typeof Object.hasOwn === 'function' &&
    typeof structuredClone === 'function'
  if (ok) return
  var root = document.getElementById('root')
  // src/main.tsx doesn't start the app when this is set, so the message stays.
  root.setAttribute('data-too-old', '')
  root.innerHTML =
    '<div style="max-width:32rem;margin:15vh auto;padding:0 1.5rem;font-family:Manrope,system-ui,sans-serif;color:#0b1f2e">' +
    '<h1 style="font-size:1.5rem;font-weight:700;margin:0 0 .75rem">Please update your browser</h1>' +
    '<p style="font-size:1rem;line-height:1.5;margin:0">This browser is too old for Audit Differently. ' +
    'Update to the latest Safari, Chrome, Edge or Firefox, then open this page again.</p></div>'
})()
