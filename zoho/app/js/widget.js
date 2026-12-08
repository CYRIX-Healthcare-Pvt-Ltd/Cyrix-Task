/*
  Cyrix My Task in Zoho Mail's right panel (8 Dec). Zoho's library tells us which mail is open; we pass only its
  subject, sender, id and folder to the My Task page shown below, which does the rest. Nothing else is read.
*/
(function () {
  var local = /^(127\.0\.0\.1|localhost)$/.test(location.hostname)
  var PANEL = local ? 'http://localhost:5179/tasks/zoho.html' : 'https://app.cyrix.in/tasks/zoho.html'
  var ORIGIN = new URL(PANEL).origin
  var frame = document.getElementById('panel')
  var ready = false
  var last = { type: 'cyrix-zoho-mail', none: true }

  function send() { if (ready) frame.contentWindow.postMessage(last, ORIGIN) }
  function show(info) {
    if (!info || !info.MSGID) { last = { type: 'cyrix-zoho-mail', none: true } }
    else last = { type: 'cyrix-zoho-mail', subject: info.SUBJECT || '', from: info.FROM || '', msgId: String(info.MSGID), folder: info.FOLDERNAME || '' }
    send()
  }

  window.addEventListener('message', function (e) {
    if (e.source === frame.contentWindow && e.origin === ORIGIN && e.data && e.data.type === 'cyrix-zoho-ready') { ready = true; send() }
  })
  frame.src = PANEL

  var sdk = window.AppSDK = SigmaSDK.MAIL.init(function () {
    sdk.get(['currentMailInfo']).then(show, function () { show(null) })
  })
  sdk.on('mail_preview', function (m) {
    if (!m || !m.MSGID) return
    sdk.get(['mailInfo', m.MSGID]).then(show, function () { show(m) })
  })
  sdk.on('mail_close', function () { show(null) })
})()
