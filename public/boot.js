// Keep this file independent of the main bundle. A parse error in app.js
// must still leave the native retry controls available on an old WebView.
(function () {
  'use strict'
  function report(state) {
    if (window.ZhiyuAndroid && window.ZhiyuAndroid.startup) window.ZhiyuAndroid.startup(state)
  }
  function failure(event) {
    if (event.target === window) {
      report(event.error && event.error.name === 'SyntaxError' ? 'syntax' : 'script')
    } else if (event.target.tagName === 'SCRIPT' || event.target.rel === 'stylesheet') {
      report('asset')
    }
  }
  window.addEventListener('error', failure, true)
  window.zhiyuBooted = function () {
    window.removeEventListener('error', failure, true)
    report('ready')
  }

  // Only patch missing methods in the private catalogue, never a platform
  // page. The compiler's object-spread helper itself uses descriptors.
  if (!Object.getOwnPropertyDescriptors) {
    Object.defineProperty(Object, 'getOwnPropertyDescriptors', {
      configurable: true, writable: true, value: function (value) {
        var obj = Object(value)
        var result = Object.create(null)
        var keys = Object.getOwnPropertyNames(obj)
        if (Object.getOwnPropertySymbols) keys = keys.concat(Object.getOwnPropertySymbols(obj))
        keys.forEach(function (key) { result[key] = Object.getOwnPropertyDescriptor(obj, key) })
        return result
      }
    })
  }
  if (!Promise.prototype.finally) {
    Object.defineProperty(Promise.prototype, 'finally', {
      configurable: true, writable: true, value: function (finish) {
        if (typeof finish !== 'function') return this.then(finish, finish)
        return this.then(function (value) {
          return Promise.resolve(finish()).then(function () { return value })
        }, function (reason) {
          return Promise.resolve(finish()).then(function () { throw reason })
        })
      }
    })
  }
})()
