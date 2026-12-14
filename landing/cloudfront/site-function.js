// CloudFront Function (cloudfront-js-2.0, viewer request) in front of the static landing site in S3
// (deploy/terraform/landing.tf). It does what a server did before:
//   - www.<domain> goes to <domain> in one permanent redirect;
//   - old addresses go to where their content lives now;
//   - clean addresses map to the exported files: / → /index.html, /contact → /contact.html,
//     /contact/ → a redirect to /contact.
// Plain ES5-style JavaScript: CloudFront Functions have no modules. landing/lib/__tests__/site-function.test.ts
// loads this file and checks it.

var MOVED = {
  '/board': { to: '/how-it-works#board', status: 301 },
  '/tools': { to: '/how-it-works#tools', status: 301 },
  // The status page is gone; old links land on the home page.
  '/status': { to: '/', status: 302 },
}

function query(qs) {
  var parts = []
  for (var k in qs) {
    var v = qs[k]
    if (v.multiValue) {
      for (var i = 0; i < v.multiValue.length; i++) parts.push(k + '=' + v.multiValue[i].value)
    } else {
      parts.push(k + '=' + v.value)
    }
  }
  return parts.length ? '?' + parts.join('&') : ''
}

function redirect(status, location) {
  return {
    statusCode: status,
    statusDescription: status === 301 ? 'Moved Permanently' : 'Found',
    headers: { location: { value: location }, 'cache-control': { value: 'max-age=3600' } },
  }
}

function handler(event) {
  var req = event.request
  var host = (req.headers.host && req.headers.host.value) || ''
  var uri = req.uri

  if (host.indexOf('www.') === 0) {
    return redirect(301, 'https://' + host.slice(4) + uri + query(req.querystring))
  }
  var moved = MOVED[uri.length > 1 ? uri.replace(/\/+$/, '') : uri]
  if (moved) return redirect(moved.status, moved.to)
  if (uri.length > 1 && uri.charAt(uri.length - 1) === '/') {
    return redirect(301, uri.replace(/\/+$/, '') + query(req.querystring))
  }
  // Files without an extension that are files, not pages (deploy.sh's /.well-known/landing-rev).
  if (uri.indexOf('/.well-known/') === 0) return req
  if (uri === '/') {
    req.uri = '/index.html'
  } else if (uri.slice(uri.lastIndexOf('/') + 1).indexOf('.') === -1) {
    req.uri = uri + '.html'
  }
  return req
}
