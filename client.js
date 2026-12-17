// dsh-cpa-web-search client half: the bundle configuration page.
//
// The page loads the live provider/model catalog and the persisted settings
// from the Host. Each model follows the default rule (gpt-* -> alpha,
// deepseek-* -> DeepSeek official) unless the page saves an explicit override.
// Only an explicit save writes the storage file.
window.__ModuleLoader__.load({
  id: 'dsh-cpa-web-search',
  factory: (require) => {
    const React = require('react')
    const { useEffect, useState } = React
    const h = React.createElement
    const RPC_PATH = '/cpa-web-search-rpc'
    const NS = 'cpaWebSearch'
    const COMPANION_REPO = 'https://github.com/HanEightTurtle/dsh-plugin-plain-session-id'
    const DICTS = {
      en: {
        title: 'CPA Web Search',
        enable: 'Enable web_search takeover',
        hintDefault: 'Off by default. Once enabled, models whose id starts with gpt- use Alpha Search and deepseek- use DeepSeek official search; other models keep the official web_search. web_fetch always stays on the official tool.',
        hintNoFallback: 'Managed routes never fall back: a missing CPA_API_KEY, missing session id, HTTP error, or malformed response fails the call instead of running the official web_search.',
        credentialMissing: 'CPA_API_KEY is not configured: managed searches fail instead of falling back to the official web_search.',
        companionTitle: 'Recommended companion plugin',
        companionMissing: 'Optional, but recommended: dsh-plugin-plain-session-id keeps the alpha search session id aligned with model requests using the same prefix stripping and seeded/fork lineage rules. It is not installed automatically; the takeover works without it and then sends the stored DSH session id.',
        companionInstall: 'Install instructions',
        companionHint: 'Open Plugins → Add plugin, then enter the package name below. Installing and enabling it is optional; re-check this page after installation.',
        companionCopy: 'Copy package name',
        companionCopied: 'Copied',
        companionCopyUnavailable: 'The browser did not expose a clipboard; select the package name above and copy it.',
        companionOpen: 'Open the plugin list',
        companionOpenUnavailable: 'Open Plugins → Add plugin and enter the package name shown above.',
        companionRecheck: 'Re-check',
        companionClose: 'Close',
        backendLegend: 'Backends',
        alphaLegend: 'Alpha Search sends POST <baseURL>/alpha/search with the current session id and route model. web_search sends commands.search_query, keeping the official tool name, schema, and card. It is the default for gpt-* models and needs Codex alpha support on CPA. Only web_search is replaced; web_fetch stays official.',
        deepseekLegend: 'DeepSeek official search sends POST <baseURL>/messages with the native web_search_20250305 tool. It is the default for deepseek-* models and needs a DeepSeek official (Anthropic-compatible) channel on CPA. An OpenAI-compatible channel downgrades the native tool and cannot run this backend.',
        overridesTitle: 'Provider / model overrides',
        overridesHint: 'The default rule classifies by model-id prefix. Override any provider+model pair here; choosing "Follow default" restores the rule. Saved changes apply to the next model request.',
        thirdPartyHint: 'Only third-party providers are listed: this plugin sends search requests to CPA, so DSH first-party DeepSeek providers are never managed.',
        noProviders: 'No registered provider was found.',
        noModels: 'No models',
        allAlpha: 'All Alpha',
        allDeepseek: 'All DeepSeek',
        allDefault: 'All default',
        missingTitle: 'Saved overrides that are not currently registered:',
        endpointLabel: 'Endpoint:',
        endpointFromProvider: 'from the DSH provider settings',
        endpointFromConfig: 'from the plugin config override',
        endpointMissingOne: 'no CPA endpoint',
        endpointHostRestart: 'The Host plugin code is older than this page: restart DSH, then reload this page.',
        endpointHostRestartShort: 'unknown until the Host is restarted',
        endpointNoLoader: 'unknown: the profile could not be read',
        endpointNoBaseURL: 'unknown: the provider settings have no baseURL',
        endpointInvalidBaseURL: 'unknown: the provider baseURL is not an http(s) URL without a query or fragment',
        endpointNoEntry: 'unknown: no provider settings entry',
        endpointLookupFailed: 'unknown: reading the provider settings failed',
        endpointWarningTitle: 'Missing CPA endpoint',
        endpointWarning: 'These providers have no baseURL in DSH settings and no plugin override, so their managed searches cannot reach CPA: {providers}. Set the address in DSH settings, or set baseURL in this plugin config.',
        remove: 'Remove',
        headersTitle: 'Alpha fixed headers',
        headersHint: 'Applies to the Alpha Search backend only. Defaults follow the CPA Codex snapshot; a blank value means the header is not sent. DeepSeek official search uses its own Anthropic headers and the configured User-Agent.',
        resetDefault: 'Restore default',
        resetAll: 'Restore all defaults',
        loading: 'Reading CPA Web Search settings…',
        retry: 'Retry',
        save: 'Save',
        saving: 'Saving…',
        refresh: 'Reload',
        refreshHint: 'Discard unsaved edits and read the settings again from the Host.',
        unsaved: 'Unsaved changes',
        headerDefault: 'Default: {value}. A blank value means the header is not sent.',
        noModelsFor: 'No models registered for this provider, so its bulk actions are unavailable.',
        savedTo: 'Saved to {path}',
        dataPath: 'Data: {path}',
        followDefaultWith: 'Follow default ({backend})',
        followDefaultNone: 'Follow default (not managed)',
        backendAlpha: 'Alpha Search',
        backendDeepseek: 'DeepSeek official search',
      },
      zh: {
        title: 'CPA Web Search',
        enable: '启用 web_search 接管',
        hintDefault: '默认关闭。启用后，模型名以 gpt- 开头的路由走 Alpha Search，以 deepseek- 开头的路由走 DeepSeek 官方搜索；其他模型不接管，继续使用官方 web_search。web_fetch 始终使用官方实现。',
        hintNoFallback: '已接管路由不会回退：缺少 CPA_API_KEY、缺少会话 ID、HTTP 错误或非法响应都会直接报错，不会调用官方 web_search。',
        credentialMissing: 'CPA_API_KEY 未配置：已接管路由的搜索会直接报错，不回退官方 web_search。',
        companionTitle: '推荐安装配套插件',
        companionMissing: '可选但推荐：dsh-plugin-plain-session-id 可让 Alpha 搜索与模型请求使用相同的 provider 会话 ID（同样的前缀剥离与 seeded/分叉谱系规则）。它不会随本插件自动安装；未安装也可以启用接管，此时发送 DSH 存储的原始会话 ID。',
        companionInstall: '安装方法',
        companionHint: '打开 Plugins → Add plugin，粘贴下面的包名。安装并启用是可选操作；安装完成后可点“重新检测”刷新本页状态。',
        companionCopy: '复制包名',
        companionCopied: '已复制',
        companionCopyUnavailable: '浏览器没有提供剪贴板权限，请手动选中上面的包名复制。',
        companionOpen: '打开插件页',
        companionOpenUnavailable: '请打开 Plugins → Add plugin，粘贴上面的包名。',
        companionRecheck: '重新检测',
        companionClose: '关闭',
        backendLegend: '后端说明',
        alphaLegend: 'Alpha Search 请求 POST <baseURL>/alpha/search，复用当前会话 ID 与路由模型。web_search 发送 commands.search_query，保留官方工具名、schema 与卡片。默认用于 gpt-* 模型，需要该模型在 CPA 上有 Codex alpha 能力。只替换 web_search，web_fetch 保持官方实现。',
        deepseekLegend: 'DeepSeek 官方搜索请求 POST <baseURL>/messages，携带原生 web_search_20250305 工具；默认用于 deepseek-* 模型。要求该模型在 CPA 上由 DeepSeek 官方渠道（Anthropic 兼容）提供；OpenAI 兼容渠道会把原生工具降级成普通函数，不能用于此 backend。',
        overridesTitle: 'Provider / 模型覆盖',
        overridesHint: '默认按模型名前缀分类。这里可以按 provider+模型手动覆盖；选择“跟随默认”即恢复自动分类。保存后下一步模型请求生效。',
        thirdPartyHint: '这里只列出第三方 provider：插件会把搜索请求发往 CPA，DSH 自带的 DeepSeek provider 永远不会被接管。',
        noProviders: '没有读取到已注册的 provider。',
        noModels: '没有可用模型',
        allAlpha: '全部 Alpha',
        allDeepseek: '全部 DeepSeek',
        allDefault: '全部跟随默认',
        missingTitle: '以下已保存的覆盖当前没有注册：',
        endpointLabel: '请求地址：',
        endpointFromProvider: '来自 DSH 的 provider 设置',
        endpointFromConfig: '来自插件配置覆盖',
        endpointMissingOne: '没有 CPA 请求地址',
        endpointHostRestart: 'Host 插件代码比本页旧：请重启 DSH，再重新读取本页。',
        endpointHostRestartShort: '需重启 DSH 后才可读取',
        endpointNoLoader: '未知：无法读取 profile',
        endpointNoBaseURL: '未知：provider 设置里没有 baseURL',
        endpointInvalidBaseURL: '未知：provider 的 baseURL 不是不带查询串或片段的 http(s) 地址',
        endpointNoEntry: '未知：没有该 provider 的设置条目',
        endpointLookupFailed: '未知：读取 provider 设置失败',
        endpointWarningTitle: '缺少 CPA 请求地址',
        endpointWarning: '这些 provider 在 DSH 设置里没有 baseURL，插件配置也没有覆盖，接管的搜索无法连到 CPA：{providers}。请在 DSH 设置里填写地址，或在本插件配置里设置 baseURL。',
        remove: '移除',
        headersTitle: 'Alpha 固定 Headers',
        headersHint: '只作用于 Alpha Search backend。默认值取自 CPA 的 Codex 参数快照；留空表示不发送该 header。DeepSeek 官方搜索 backend 使用独立的 Anthropic 请求头与配置中的 User-Agent。',
        resetDefault: '还原默认',
        resetAll: '全部还原默认',
        loading: '正在读取 CPA Web Search 配置…',
        retry: '重试',
        save: '保存',
        saving: '保存中…',
        refresh: '重新读取',
        refreshHint: '丢弃未保存的修改，重新从 Host 读取配置。',
        unsaved: '有未保存的修改',
        headerDefault: '默认值：{value}。留空表示不发送该 header。',
        noModelsFor: '该 provider 没有注册模型，批量操作不可用。',
        savedTo: '已保存到 {path}',
        dataPath: '数据：{path}',
        followDefaultWith: '跟随默认（{backend}）',
        followDefaultNone: '跟随默认（不接管）',
        backendAlpha: 'Alpha Search',
        backendDeepseek: 'DeepSeek 官方搜索',
      },
    }
    const HEADER_LABELS = ['User-Agent', 'Originator']
    const BACKEND_OPTIONS = [
      ['', 'followDefault'],
      ['alpha', 'backendAlpha'],
      ['deepseek', 'backendDeepseek'],
    ]

    function defaultBackendLabel(model, tr) {
      const backend = model?.defaultBackend
      if (backend === 'alpha' || backend === 'deepseek') {
        return tr('followDefaultWith', {
          backend: tr(backend === 'alpha' ? 'backendAlpha' : 'backendDeepseek'),
        })
      }
      return tr('followDefaultNone')
    }

    const styles = {
      page: {
        padding: '16px',
        display: 'grid',
        gap: '14px',
        maxWidth: '980px',
        color: 'var(--dsw-alias-label-primary)',
      },
      card: {
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '10px',
        padding: '12px 14px',
        background: 'var(--dsw-alias-bg-layer-1)',
        display: 'grid',
        gap: '10px',
      },
      title: { margin: 0, fontSize: '15px', fontWeight: 600 },
      hint: { margin: 0, color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', lineHeight: 1.5 },
      provider: { borderTop: '1px solid var(--dsw-alias-border-l2)', paddingTop: '10px', display: 'grid', gap: '8px' },
      providerHead: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center', gap: '10px' },
      providerName: { display: 'flex', alignItems: 'baseline', gap: '8px', minWidth: 0 },
      providerActions: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' },
      models: { display: 'grid', gap: '6px' },
      model: { display: 'grid', gridTemplateColumns: 'minmax(140px, 240px) minmax(0, 280px)', gap: '10px', alignItems: 'center', fontSize: '12px', minWidth: 0 },
      modelName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      muted: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' },
      row: { display: 'grid', gridTemplateColumns: 'minmax(130px, 180px) minmax(0, 1fr) auto', gap: '8px', alignItems: 'center' },
      input: {
        width: '100%',
        boxSizing: 'border-box',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '6px',
        padding: '5px 8px',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        font: 'inherit',
        fontSize: '12px',
      },
      select: {
        width: '100%',
        boxSizing: 'border-box',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '6px',
        padding: '4px 6px',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontSize: '12px',
      },
      button: {
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '6px',
        padding: '5px 10px',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
        font: 'inherit',
        fontSize: '12px',
      },
      primary: {
        border: '1px solid var(--dsw-alias-brand-primary)',
        borderRadius: '6px',
        padding: '6px 14px',
        background: 'var(--dsw-alias-brand-primary)',
        color: 'var(--dsw-alias-label-primary-foreground)',
        cursor: 'pointer',
        font: 'inherit',
        fontSize: '12px',
      },
      footer: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
      notice: { fontSize: '12px', color: 'var(--dsw-alias-state-success-primary)' },
      dirty: { fontSize: '12px', color: 'var(--dsw-alias-state-warning-primary, #b26a00)' },
      error: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' },
      warning: { fontSize: '12px', color: 'var(--dsw-alias-state-warning-primary, #b26a00)' },
      badge: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' },
      toggle: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600 },
      code: { fontFamily: 'var(--ds-font-family-code, ui-monospace, monospace)', fontSize: '11px' },
      legend: { display: 'grid', gap: '4px', fontSize: '12px', lineHeight: 1.55 },
      endpoint: { display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap', margin: 0 },
      endpointLabel: { color: 'var(--dsw-alias-label-secondary)', fontSize: '11px' },
      endpointSource: { color: 'var(--dsw-alias-label-secondary)', fontSize: '11px' },
      warningCard: {
        border: '1px solid var(--dsw-alias-state-warning-primary, #b26a00)',
        borderRadius: '8px',
        padding: '10px 12px',
        display: 'grid',
        gap: '8px',
      },
      overlay: {
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        background: 'rgba(0, 0, 0, 0.45)',
      },
      dialog: {
        width: '100%',
        maxWidth: '560px',
        maxHeight: '80vh',
        overflow: 'auto',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '10px',
        padding: '16px 18px',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        display: 'grid',
        gap: '12px',
        boxShadow: '0 12px 40px rgba(0, 0, 0, 0.25)',
      },
      codeBlock: {
        margin: 0,
        padding: '8px 10px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '6px',
        background: 'var(--dsw-alias-bg-layer-2)',
        fontFamily: 'var(--ds-font-family-code, ui-monospace, monospace)',
        fontSize: '12px',
        overflowX: 'auto',
      },
      dialogActions: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      link: { color: 'var(--dsw-alias-brand-primary)', fontSize: '12px' },
    }

    function rpc(ctx, method, payload) {
      const call = ctx?.connection?.rpc?.call
      if (typeof call !== 'function') return Promise.reject(new Error('connection is unavailable'))
      return Promise.resolve(call(RPC_PATH, method, payload ?? {})).then(result => {
        if (result !== null && typeof result === 'object' && result.ok === true) return result.value
        throw new Error(result?.error?.message ?? 'RPC failed')
      })
    }

    function clone(value) {
      return JSON.parse(JSON.stringify(value))
    }

    const hasOwn = (object, key) => object !== null
      && typeof object === 'object'
      && Object.prototype.hasOwnProperty.call(object, key)

    function setOwn(object, key, value) {
      Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true })
    }

    function emptySettings() {
      return { enabled: false, overrides: {}, headers: {} }
    }

    function routeOverride(settings, provider, model) {
      const overrides = settings?.overrides
      if (!hasOwn(overrides, provider)) return ''
      const models = overrides[provider]
      if (!hasOwn(models, model)) return ''
      const backend = models[model]
      return backend === 'alpha' || backend === 'deepseek' ? backend : ''
    }

    const disabledLook = style => ({ ...style, opacity: 0.5, cursor: 'not-allowed' })
    const buttonStyle = disabled => disabled === true ? disabledLook(styles.button) : styles.button
    const primaryStyle = disabled => disabled === true ? disabledLook(styles.primary) : styles.primary

    function SettingsPage({ api, t, openPlugins }) {
      const tr = (key, params) => (typeof t === 'function' ? t(key, params) : key)
      const [data, setData] = useState(null)
      const [settings, setSettings] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [companionOpen, setCompanionOpen] = useState(false)
      const [companionCopied, setCompanionCopied] = useState(false)

      const load = async () => {
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const value = await api('load')
          setData(value)
          setSettings(clone(value.settings ?? emptySettings()))
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setBusy(false)
        }
      }

      useEffect(() => {
        void load()
      }, [])

      useEffect(() => {
        if (!companionOpen) return undefined
        const onKeyDown = event => {
          if (event.key === 'Escape') setCompanionOpen(false)
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
      }, [companionOpen])

      const setBackend = (provider, model, backend) => {
        setSettings(current => {
          if (current === null) return current
          const overrides = { ...(current.overrides ?? {}) }
          const existing = hasOwn(overrides, provider) ? overrides[provider] : undefined
          const models = existing !== null && typeof existing === 'object' && !Array.isArray(existing)
            ? { ...existing }
            : {}
          if (backend === '') delete models[model]
          else setOwn(models, model, backend)
          if (Object.keys(models).length > 0) setOwn(overrides, provider, models)
          else delete overrides[provider]
          return { ...current, overrides }
        })
        setNotice('')
      }

      const setProviderBackend = (provider, backend) => {
        setSettings(current => {
          if (current === null) return current
          const overrides = { ...(current.overrides ?? {}) }
          if (backend === '') {
            delete overrides[provider]
          } else {
            const models = (data?.catalog ?? []).find(item => item.id === provider)?.models ?? []
            const selected = {}
            for (const model of models) setOwn(selected, model.id, backend)
            setOwn(overrides, provider, selected)
          }
          return { ...current, overrides }
        })
        setNotice('')
      }

      const setHeader = (name, value) => {
        setSettings(current => current === null ? current : { ...current, headers: { ...current.headers, [name]: value } })
        setNotice('')
      }

      const setEnabled = checked => {
        setSettings(current => current === null ? current : { ...current, enabled: checked })
        setNotice('')
      }

      const resetHeader = name => {
        setHeader(name, data?.defaults?.headers?.[name] ?? '')
      }

      const resetAllHeaders = () => {
        setSettings(current => current === null ? current : { ...current, headers: clone(data?.defaults?.headers ?? {}) })
        setNotice('')
      }

      const save = async () => {
        if (settings === null) return
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const value = await api('save', { settings })
          setData(current => current === null ? current : { ...current, settings: value.settings, warning: '' })
          setSettings(clone(value.settings))
          setNotice(tr('savedTo', { path: value.dataPath ?? data?.dataPath ?? 'state.json' }))
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setBusy(false)
        }
      }

      if (data === null || settings === null) {
        return h('div', { style: styles.page },
          h('p', { style: error === '' ? styles.hint : styles.error }, error === '' ? tr('loading') : error),
          h('button', { type: 'button', style: styles.button, disabled: busy, onClick: () => void load() }, tr('retry')),
        )
      }

      const saved = data.settings ?? emptySettings()
      const dirty = JSON.stringify(settings) !== JSON.stringify(saved)
      const companionMissing = data.companionInstalled === false
      const companionPackage = typeof data.companionPackage === 'string' && data.companionPackage !== ''
        ? data.companionPackage
        : 'dsh-plugin-plain-session-id'
      const copyCompanion = async () => {
        const clipboard = globalThis.navigator?.clipboard
        if (clipboard === undefined || typeof clipboard.writeText !== 'function') {
          setError(tr('companionCopyUnavailable'))
          return
        }
        try {
          await clipboard.writeText(companionPackage)
          setCompanionCopied(true)
          setError('')
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      }
      // A Host that predates endpoint reporting returns no endpointLookup: the
      // page then explains the restart instead of claiming the address is absent.
      const endpointLookup = data.endpointLookup
      const hostOutdated = endpointLookup === undefined && Array.isArray(data.catalog) && data.catalog.length > 0
      const endpointReasonLabel = reason => {
        // Without endpoint reporting the Host itself is the reason, not the
        // provider settings.
        if (hostOutdated) return tr('endpointHostRestartShort')
        if (reason === 'no-loader') return tr('endpointNoLoader')
        if (reason === 'no-baseurl') return tr('endpointNoBaseURL')
        if (reason === 'invalid-baseurl') return tr('endpointInvalidBaseURL')
        if (reason === 'lookup-failed') return tr('endpointLookupFailed')
        return tr('endpointNoEntry')
      }
      const catalog = Array.isArray(data.catalog) ? data.catalog : []
      const excluded = new Set(Array.isArray(data.excludedProviders) ? data.excludedProviders : [])
      const known = new Set(catalog.flatMap(provider => (provider.models ?? []).map(model => provider.id + '\0' + model.id)))
      const missing = []
      for (const [provider, models] of Object.entries(settings.overrides ?? {})) {
        if (excluded.has(provider)) continue
        for (const [model, backend] of Object.entries(models ?? {})) {
          if (!known.has(provider + '\0' + model)) missing.push({ provider, model, backend })
        }
      }

      return h('div', { style: styles.page },
        h('div', { style: styles.card },
          h('h3', { style: styles.title }, tr('title')),
          h('label', { style: styles.toggle },
            h('input', {
              type: 'checkbox',
              checked: settings.enabled === true,
              onChange: event => setEnabled(event.target.checked),
            }),
            h('span', null, tr('enable')),
          ),
          h('p', { style: styles.hint }, tr('hintDefault')),
          h('p', { style: styles.hint }, tr('hintNoFallback')),
          companionMissing
            ? h('div', { style: styles.warningCard },
                h('strong', null, tr('companionTitle')),
                h('p', { style: styles.hint }, tr('companionMissing')),
                h('div', { style: styles.dialogActions },
                  h('button', { type: 'button', style: styles.button, onClick: () => {
                    setCompanionCopied(false)
                    setCompanionOpen(true)
                  } }, tr('companionInstall')),
                  h('button', { type: 'button', style: styles.button, disabled: busy, onClick: () => void load() }, tr('companionRecheck')),
                ),
              )
            : null,
          settings.enabled === true && data.credentialConfigured === false
            ? h('p', { style: styles.warning }, tr('credentialMissing'))
            : null,
          data.warning ? h('p', { style: styles.warning }, data.warning) : null,
          data.catalogError ? h('p', { style: styles.warning }, data.catalogError) : null,
          hostOutdated
            ? h('div', { style: styles.warningCard },
                h('strong', null, tr('endpointWarningTitle')),
                h('p', { style: styles.hint }, tr('endpointHostRestart')),
              )
            : Array.isArray(data.endpointMissing) && data.endpointMissing.length > 0
              ? h('div', { style: styles.warningCard },
                  h('strong', null, tr('endpointWarningTitle')),
                  h('p', { style: styles.hint }, tr('endpointWarning', { providers: data.endpointMissing.join(', ') })),
                )
              : null,
        ),
        h('div', { style: styles.card },
          h('h3', { style: styles.title }, tr('backendLegend')),
          h('div', { style: styles.legend },
            h('div', null, h('strong', null, tr('backendAlpha')), ': ', tr('alphaLegend')),
            h('div', null, h('strong', null, tr('backendDeepseek')), ': ', tr('deepseekLegend')),
          ),
        ),
        h('div', { style: styles.card },
          h('h3', { style: styles.title }, tr('overridesTitle')),
          h('p', { style: styles.hint }, tr('overridesHint')),
          h('p', { style: styles.hint }, tr('thirdPartyHint')),
          catalog.length === 0 ? h('p', { style: styles.muted }, tr('noProviders')) : null,
          catalog.map(provider => {
            const models = provider.models ?? []
            return h('div', { key: provider.id, style: styles.provider },
              h('div', { style: styles.providerHead },
                h('div', { style: styles.providerName },
                  h('strong', { style: { fontSize: '13px' } }, provider.name || provider.id),
                  provider.name !== undefined && provider.name !== provider.id
                    ? h('span', { style: styles.badge }, provider.id)
                    : null,
                ),
                h('div', { style: styles.providerActions },
                  h('button', { type: 'button', style: buttonStyle(models.length === 0), disabled: models.length === 0, title: models.length === 0 ? tr('noModelsFor') : undefined, onClick: () => setProviderBackend(provider.id, 'alpha') }, tr('allAlpha')),
                  h('button', { type: 'button', style: buttonStyle(models.length === 0), disabled: models.length === 0, title: models.length === 0 ? tr('noModelsFor') : undefined, onClick: () => setProviderBackend(provider.id, 'deepseek') }, tr('allDeepseek')),
                  h('button', { type: 'button', style: buttonStyle(models.length === 0), disabled: models.length === 0, title: models.length === 0 ? tr('noModelsFor') : undefined, onClick: () => setProviderBackend(provider.id, '') }, tr('allDefault')),
                ),
              ),
              h('p', { style: styles.endpoint },
                h('span', { style: styles.endpointLabel }, tr('endpointLabel')),
                h('span', { style: provider.baseURL ? styles.code : styles.warning },
                  provider.baseURL || endpointReasonLabel(provider.baseURLReason)),
                provider.baseURLSource === 'provider'
                  ? h('span', { style: styles.endpointSource }, tr('endpointFromProvider'))
                  : provider.baseURLSource === 'config'
                    ? h('span', { style: styles.endpointSource }, tr('endpointFromConfig'))
                    : null,
              ),
              provider.error ? h('p', { style: styles.warning }, provider.error) : null,
              models.length === 0
                ? h('p', { style: styles.muted }, tr('noModels'))
                : h('div', { style: styles.models }, models.map(model => h('label', { key: model.id, style: styles.model, title: model.id },
                  h('span', { style: styles.modelName }, model.name || model.id),
                  h('select', {
                    style: styles.select,
                    value: routeOverride(settings, provider.id, model.id),
                    onChange: event => setBackend(provider.id, model.id, event.target.value),
                  }, BACKEND_OPTIONS.map(([value, labelKey]) => h('option', { key: value, value },
                    value === '' ? defaultBackendLabel(model, tr) : tr(labelKey)))),
                ))),
            )
          }),
          missing.length > 0 ? h('div', { style: styles.card },
            h('p', { style: styles.warning }, tr('missingTitle')),
            missing.map(item => h('div', { key: item.provider + '\0' + item.model, style: styles.row },
              h('span', { style: styles.code }, item.provider + ' / ' + item.model),
              h('span', { style: styles.badge }, tr(item.backend === 'alpha' ? 'backendAlpha' : 'backendDeepseek')),
              h('button', { type: 'button', style: styles.button, onClick: () => setBackend(item.provider, item.model, '') }, tr('remove')),
            )),
          ) : null,
        ),
        h('div', { style: styles.card },
          h('h3', { style: styles.title }, tr('headersTitle')),
          h('p', { style: styles.hint }, tr('headersHint')),
          HEADER_LABELS.map(name => h('div', { key: name, style: styles.row },
            h('span', { style: { fontSize: '12px' } }, name),
            h('input', {
              style: styles.input,
              value: settings.headers?.[name] ?? '',
              placeholder: data.defaults?.headers?.[name] ?? '',
              title: tr('headerDefault', { value: (data.defaults?.headers?.[name] ?? '') || '—' }),
              onChange: event => setHeader(name, event.target.value),
            }),
            h('button', { type: 'button', style: styles.button, onClick: () => resetHeader(name) }, tr('resetDefault')),
          )),
          h('div', null, h('button', { type: 'button', style: styles.button, onClick: resetAllHeaders }, tr('resetAll'))),
        ),
        h('div', { style: styles.footer },
          h('button', {
            type: 'button',
            style: primaryStyle(busy || !dirty),
            disabled: busy || !dirty,
            onClick: () => void save(),
          }, busy ? tr('saving') : tr('save')),
          h('button', { type: 'button', style: buttonStyle(busy), disabled: busy, title: tr('refreshHint'), onClick: () => void load() }, tr('refresh')),
          dirty ? h('span', { style: styles.dirty }, tr('unsaved')) : null,
          notice ? h('span', { style: styles.notice }, notice) : null,
          error ? h('span', { style: styles.error }, error) : null,
          h('span', { style: styles.badge }, tr('dataPath', { path: data.dataPath })),
        ),
        companionMissing && companionOpen
          ? h('div', {
              style: styles.overlay,
              role: 'dialog',
              'aria-modal': true,
              'aria-label': tr('companionTitle'),
              onClick: event => {
                if (event.target === event.currentTarget) setCompanionOpen(false)
              },
            },
              h('div', { style: styles.dialog },
                h('h3', { style: styles.title }, tr('companionTitle')),
                h('p', { style: styles.hint }, tr('companionHint')),
                h('pre', { style: styles.codeBlock }, companionPackage),
                h('a', { style: styles.link, href: COMPANION_REPO, target: '_blank', rel: 'noreferrer' }, COMPANION_REPO),
                h('div', { style: styles.dialogActions },
                  h('button', { type: 'button', style: styles.button, onClick: () => void copyCompanion() },
                    companionCopied ? tr('companionCopied') : tr('companionCopy')),
                  h('button', {
                    type: 'button',
                    style: styles.primary,
                    onClick: () => {
                      setCompanionOpen(false)
                      if (openPlugins() === false) setError(tr('companionOpenUnavailable'))
                    },
                  }, tr('companionOpen')),
                  h('button', { type: 'button', style: styles.button, onClick: () => setCompanionOpen(false) }, tr('companionClose')),
                ),
              ),
            )
          : null,
      )
    }

    const exports = {
      name: 'cpa-web-search-settings',
      inject: ['slots', 'connection', 'locale'],
      apply(ctx) {
        const register = () => ctx.locale.register(NS, DICTS)
        if (typeof ctx.effect === 'function') ctx.effect(register, 'cpa-web-search: dictionaries')
        else register()
        const t = typeof ctx.locale?.bind === 'function' ? ctx.locale.bind(NS) : key => key
        const api = (method, payload) => rpc(ctx, method, payload)
        // The plugin manager's navigation service is optional and may mount
        // after this page, so it is looked up per click, never captured.
        const openPlugins = () => {
          try {
            const navigation = typeof ctx.get === 'function' ? ctx.get('pluginNavigation') : undefined
            if (navigation !== undefined && typeof navigation.openList === 'function') {
              navigation.openList()
              return true
            }
          } catch {
            /* the dialog still shows the package name and repository */
          }
          return false
        }
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-cpa-web-search',
          locale: NS,
        }, props => h(SettingsPage, { ...props, api, t, openPlugins })))
      },
    }
    return exports
  },
})
