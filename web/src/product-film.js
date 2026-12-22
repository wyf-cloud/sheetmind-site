const FILM_CACHE_PREFIX = 'sheetmind-film-cache'

function filmCacheName(prefix, version = '1') {
  return `${prefix}-${version}`
}

function canUseFilmCache() {
  return typeof caches !== 'undefined'
}

async function readCachedFilm(url, version, prefix) {
  if (!canUseFilmCache()) return null
  try {
    const cache = await caches.open(filmCacheName(prefix, version))
    const response = await cache.match(url)
    if (!response) return null
    const blob = await response.blob()
    if (!blob.size) {
      await cache.delete(url)
      return null
    }
    return blob
  } catch {
    return null
  }
}

async function writeCachedFilm(url, version, prefix, blob) {
  if (!canUseFilmCache()) return
  try {
    const cache = await caches.open(filmCacheName(prefix, version))
    await cache.put(url, new Response(blob, {
      headers: { 'content-type': blob.type || 'video/mp4' },
    }))
  } catch {
    // Playback should remain available when storage is disabled or full.
  }
}

async function deleteCachedFilm(url, version, prefix) {
  if (!canUseFilmCache()) return
  try {
    const cache = await caches.open(filmCacheName(prefix, version))
    await cache.delete(url)
  } catch {
    // A failed cleanup does not block the network fallback.
  }
}

/** Download the entire video before exposing a playable media source. */
export async function downloadFilm(url, { signal, onProgress = () => {}, idleTimeout = 45000, fetchImpl = fetch } = {}) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  let timer
  let reader
  const refreshTimeout = () => {
    clearTimeout(timer)
    timer = setTimeout(abort, idleTimeout)
  }
  try {
    refreshTimeout()
    const response = await fetchImpl(url, { signal: controller.signal, cache: 'default' })
    if (!response.ok) throw new Error(`Film download returned ${response.status}`)
    const total = Number(response.headers.get('content-length')) || 0
    const chunks = []
    let received = 0
    if (response.body) {
      reader = response.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        received += value.byteLength
        refreshTimeout()
        onProgress(received, total)
      }
    } else {
      chunks.push(await response.arrayBuffer())
    }
    if (controller.signal.aborted) throw new DOMException('Film download aborted', 'AbortError')
    const blob = new Blob(chunks, { type: 'video/mp4' })
    if (!blob.size) throw new Error('Film download is empty')
    if (total && !response.headers.get('content-encoding') && blob.size !== total) {
      throw new Error('Film download is incomplete')
    }
    return blob
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    reader?.releaseLock()
  }
}

function prepareFilm(video, url, signal) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      video.removeEventListener('canplay', ready)
      video.removeEventListener('error', failed)
      signal.removeEventListener('abort', failed)
    }
    const ready = () => { cleanup(); resolve() }
    const failed = () => { cleanup(); reject(new Error('Film preparation failed')) }
    const timer = setTimeout(failed, 20000)
    video.addEventListener('canplay', ready, { once: true })
    video.addEventListener('error', failed, { once: true })
    signal.addEventListener('abort', failed, { once: true })
    video.src = url
    video.load()
  })
}

/** Bind the same complete-download, progress, cache and playback gate to one video card. */
export function bindPreloadedVideo(player, { cachePrefix = FILM_CACHE_PREFIX } = {}) {
  if (!player || player.dataset.videoBound === 'true') return
  const video = player.querySelector('video')
  const overlay = player.querySelector('.film-loading')
  const status = player.querySelector('[data-film-status], #film-status')
  const progress = player.querySelector('.film-progress')
  const progressText = player.querySelector('.film-progress-text')
  const button = player.querySelector('.film-play')
  if (!video || !overlay || !status || !progress || !progressText || !button) return
  player.dataset.videoBound = 'true'
  let controller
  let objectUrl
  let disposed = false
  const setState = (state, message, label) => {
    player.dataset.filmState = state
    player.setAttribute('aria-busy', String(state === 'loading' || state === 'preparing'))
    status.textContent = message
    button.textContent = label
    button.disabled = state === 'loading' || state === 'preparing'
  }
  const releaseUrl = () => {
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = null
  }
  const load = async () => {
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    video.pause()
    video.controls = false
    video.removeAttribute('src')
    video.load()
    releaseUrl()
    overlay.hidden = false
    progress.hidden = progressText.hidden = false
    progress.value = 0
    progressText.textContent = '0%'
    setState('loading', '正在检查本地缓存…', '正在加载…')
    const sourceUrl = video.dataset.src
    const cacheVersion = video.dataset.cacheVersion || '1'
    const showReady = () => {
      progress.hidden = progressText.hidden = true
      setState('ready', '视频已完整加载，可以流畅观看', '播放视频')
    }
    const prepareBlob = async (blob, message) => {
      objectUrl = URL.createObjectURL(blob)
      progress.value = 100
      progressText.textContent = '100%'
      setState('preparing', message, '正在准备…')
      await prepareFilm(video, objectUrl, signal)
    }
    try {
      let blob = await readCachedFilm(sourceUrl, cacheVersion, cachePrefix)
      if (blob) {
        try {
          await prepareBlob(blob, '正在从本地缓存恢复视频…')
        } catch {
          releaseUrl()
          await deleteCachedFilm(sourceUrl, cacheVersion, cachePrefix)
          blob = null
        }
      }
      if (!blob) {
        setState('loading', '正在加载完整视频，加载完成后即可播放', '正在加载…')
        blob = await downloadFilm(sourceUrl, {
          signal,
          onProgress(received, total) {
            if (total) {
              const percent = Math.min(99, Math.floor(received / total * 100))
              progress.value = percent
              progressText.textContent = `${percent}%`
            } else {
              progress.removeAttribute('value')
              progressText.textContent = `已加载 ${(received / 1024 / 1024).toFixed(1)} MiB`
            }
          },
        })
        await writeCachedFilm(sourceUrl, cacheVersion, cachePrefix, blob)
        await prepareBlob(blob, '下载完成，正在准备播放…')
      }
      if (disposed || signal.aborted) return
      showReady()
    } catch {
      if (disposed || signal.aborted) return
      releaseUrl()
      progress.hidden = progressText.hidden = true
      setState('error', '视频加载未完成，请检查网络后重试', '重新加载')
    }
  }
  button.addEventListener('click', async () => {
    if (player.dataset.filmState === 'error') {
      void load()
    } else if (player.dataset.filmState === 'ready') {
      video.controls = true
      try {
        await video.play()
        overlay.hidden = true
        player.dataset.filmState = 'playing'
        video.focus()
      } catch {
        video.controls = false
        setState('ready', '视频已加载，请再次点击播放', '播放视频')
      }
    }
  })
  const onPageHide = (event) => {
    // Keep the Blob alive for back/forward-cache restores.
    if (event.persisted) return
    disposed = true
    controller?.abort()
    releaseUrl()
    window.removeEventListener('pagehide', onPageHide)
  }
  window.addEventListener('pagehide', onPageHide)
  void load()
}

export function bindProductFilm(root = document) {
  const video = root.querySelector('#sheetmind-film')
  bindPreloadedVideo(video?.closest('.film-player'))
}

export function bindProductTutorials(root = document) {
  root.querySelectorAll('[data-tutorial-player]').forEach(player => {
    bindPreloadedVideo(player, { cachePrefix: 'sheetmind-tutorial-cache' })
  })
}
