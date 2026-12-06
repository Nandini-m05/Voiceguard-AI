const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')

export class ApiError extends Error {
  constructor(status, code, requestId) {
    super(code)
    this.name = 'ApiError'
    Object.assign(this, { status, code, requestId })
  }
}

export function createApi(token, rejected = () => {}) {
  return async (path, { signal, method = 'GET', body } = {}) => {
    const headers = { Accept: 'application/json' }
    if (token) headers.Authorization = `Bearer ${token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    let response
    try {
      response = await fetch(base + path, { method, headers, signal,
        body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' })
    } catch (error) {
      if (error.name === 'AbortError') throw error
      throw new ApiError(0, 'CONNECTION_FAILED')
    }
    const data = await response.json().catch(() => null)
    if (!response.ok || !data) {
      if (response.status === 401) rejected()
      throw new ApiError(response.status, data?.error?.code ?? 'REQUEST_FAILED',
        data?.error?.requestId ?? response.headers.get('X-Request-ID'))
    }
    return data
  }
}

export function endpoint(path, filters = {}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== '' && value !== undefined && value !== null) query.set(key, value)
  }
  return '/api/v1' + path + (query.size ? `?${query}` : '')
}

const messages = {
  UNAUTHORIZED: 'The access token is invalid or has expired.',
  FORBIDDEN: 'Your role does not have permission to perform this action.',
  CONNECTION_FAILED: 'Could not connect to the VoiceGuard API.',
  POLICY_VERSION_EXISTS: 'That policy version already exists.',
  POLICY_VERSION_UNCHANGED: 'Choose a different policy version for the re-audit.',
  AUDIT_NOT_FOUND: 'This audit could not be found.',
  RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
  SIMULATION_DISABLED: 'Simulations are disabled in this environment.',
  INVALID_REQUEST: 'Check the values and try again.',
}

export function describeError(error) {
  return messages[error.code] ?? (error.status >= 500
    ? 'The service is temporarily unavailable. Try again shortly.'
    : 'The request could not be completed.')
}
