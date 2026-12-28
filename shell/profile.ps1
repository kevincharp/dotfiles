# ==============================================================================
#   profile.ps1 — Perfil de shell unificado (pwsh 7)
#   Portable: Windows personal / Windows laboral / cualquier máquina nueva
# ==============================================================================

if ($PSCommandPath) { $global:__ProfileFile = $PSCommandPath }

# ==============================================================================
# HELPERS DE ARRANQUE
# ==============================================================================

<#
.SYNOPSIS importar módulo sin bloquear el arranque
#>
function _TryImportModule {
    param(
        [Parameter(Mandatory)][string]$Name,
        [switch]$Quiet
    )
    try {
        Import-Module $Name -ErrorAction Stop
    } catch {
        if (-not $Quiet) {
            Write-Verbose "Módulo '$Name' no disponible: $($PSItem.Exception.Message)"
        }
    }
}

<#
.SYNOPSIS evaluar la salida de un `init` cacheada a disco
.DESCRIPTION Muchas herramientas (oh-my-posh, zoxide) generan su script de
init lanzando un proceso externo en cada arranque. Cacheamos esa salida y solo
regeneramos si alguno de los archivos "fuente" (binario, tema) es más nuevo que
el cache. Ahorra el costo de arrancar el proceso en cada terminal nueva.
#>
function _Invoke-CachedInit {
    param(
        [Parameter(Mandatory)][string]$Key,        # nombre del archivo de cache
        [Parameter(Mandatory)][scriptblock]$Generate, # genera el script de init
        [string[]]$Sources = @()                    # rutas que invalidan el cache
    )
    $cacheDir = Join-Path ($env:LOCALAPPDATA ?? $env:TEMP) 'pwsh-init-cache'
    if (-not (Test-Path $cacheDir)) { New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null }
    $cacheFile = Join-Path $cacheDir "$Key.ps1"

    $stale = $true
    if (Test-Path $cacheFile) {
        $cacheTime = (Get-Item $cacheFile).LastWriteTimeUtc
        $newest = $Sources |
            Where-Object { $_ -and (Test-Path $_) } |
            ForEach-Object { (Get-Item $_).LastWriteTimeUtc } |
            Sort-Object -Descending | Select-Object -First 1
        $stale = $newest -and ($newest -gt $cacheTime)

        # El 'init' de oh-my-posh hace dot-source de un temporal que desaparece al actualizarse,
        # sin que cambie la fecha del shim: si el cache referencia un archivo inexistente, se regenera.
        if (-not $stale) {
            foreach ($ref in [regex]::Matches((Get-Content -Raw -LiteralPath $cacheFile), "&\s*'([^']+)'")) {
                $refPath = $ref.Groups[1].Value
                if ($refPath -match '\.ps1$' -and -not (Test-Path -LiteralPath $refPath)) {
                    $stale = $true; break
                }
            }
        }
    }

    if ($stale) {
        try { (& $Generate | Out-String) | Set-Content -LiteralPath $cacheFile -Encoding UTF8 }
        catch { return }
    }
    . $cacheFile
}

<#
.SYNOPSIS verificar existencia de módulo, avisar si falta
#>
function Ensure-Module {
    param([Parameter(Mandatory)][string]$Name)

    if (Get-Module -ListAvailable -Name $Name) { return $true }

    Write-Host "Módulo '$Name' no instalado." -ForegroundColor DarkYellow
    Write-Host "  → Install-Module $Name -Scope CurrentUser" -ForegroundColor DarkYellow
    return $false
}

# ==============================================================================
# PROMPT & ESTÉTICA
# ==============================================================================

if (Get-Command oh-my-posh -ErrorAction SilentlyContinue) {
    # Si profile.ps1 es symlink, derivamos la raiz del repo desde su target
    # para no hardcodear la ubicacion del clon.
    $_profileItem = Get-Item -LiteralPath $PSCommandPath -ErrorAction SilentlyContinue
    $_repoRoot = if ($_profileItem -and $_profileItem.LinkType -eq 'SymbolicLink') {
        Split-Path (Split-Path $_profileItem.Target -Parent) -Parent
    } else { $null }

    $_ompTheme = if ($env:POSH_THEMES_PATH -and (Test-Path "$env:POSH_THEMES_PATH\claude-code.omp.json")) {
        "$env:POSH_THEMES_PATH\claude-code.omp.json"
    } elseif ($_repoRoot -and (Test-Path "$_repoRoot\shell\themes\claude-code.omp.json")) {
        "$_repoRoot\shell\themes\claude-code.omp.json"
    } else { $null }
    if ($_ompTheme) {
        # En Windows oh-my-posh es MSIX y no puede autoactualizarse: se usa una copia local
        # del tema con upgrade apagado, regenerada si el original cambia.
        $_ompLocal = Join-Path ($env:LOCALAPPDATA ?? $env:TEMP) 'pwsh-init-cache\claude-code.omp.json'
        try {
            $_srcTime = (Get-Item $_ompTheme).LastWriteTimeUtc
            if (-not (Test-Path $_ompLocal) -or (Get-Item $_ompLocal).LastWriteTimeUtc -lt $_srcTime) {
                $_ompDir = Split-Path $_ompLocal -Parent
                if (-not (Test-Path $_ompDir)) { New-Item -ItemType Directory -Path $_ompDir -Force | Out-Null }
                $_ompJson = Get-Content -Raw -LiteralPath $_ompTheme | ConvertFrom-Json
                if ($_ompJson.PSObject.Properties.Name -contains 'upgrade') {
                    $_ompJson.upgrade.auto = $false
                    $_ompJson.upgrade.notice = $false
                }
                $_ompJson | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath $_ompLocal -Encoding UTF8
            }
        } catch {
            $_ompLocal = $_ompTheme  # si algo falla, caer al tema original
        }
        $_ompBin = (Get-Command oh-my-posh).Source
        _Invoke-CachedInit -Key 'oh-my-posh' -Sources @($_ompBin, $_ompLocal) -Generate {
            oh-my-posh init pwsh --config $_ompLocal
        }.GetNewClosure()
    } else {
        Write-Host "oh-my-posh tema no encontrado — ejecutar bootstrap.ps1" -ForegroundColor DarkYellow
    }
    Remove-Variable _ompTheme, _ompLocal, _ompJson, _ompDir, _srcTime, _profileItem, _repoRoot, _ompBin -ErrorAction SilentlyContinue

    # Le indica a PSReadLine cual es el ultimo glifo del prompt para que no
    # lo re-pinte con su color default (verde) al editar la linea.
    if (Get-Command Set-PSReadLineOption -ErrorAction SilentlyContinue) {
        Set-PSReadLineOption -PromptText '❯ ', '❯ '
    }
} else {
    Write-Host "oh-my-posh no instalado → winget install JanDeDobbeleer.OhMyPosh" -ForegroundColor DarkYellow
}

# Terminal-Icons: carga diferida. Importarlo al arranque costaba ~500ms;
# lo posponemos a la primera vez que se listan archivos con objetos (ll).
$global:__TerminalIconsLoaded = $false
function _Ensure-TerminalIcons {
    if ($global:__TerminalIconsLoaded) { return }
    $global:__TerminalIconsLoaded = $true
    _TryImportModule Terminal-Icons -Quiet
}

# ==============================================================================
# ZOXIDE (cd inteligente con memoria)
# Si no está instalado, cd funciona normal. Si está, z reemplaza cd.
# Instalación: winget install ajeetdsouza.zoxide
# ==============================================================================

if (Get-Command zoxide -ErrorAction SilentlyContinue) {
    $_zoxideBin = (Get-Command zoxide).Source
    _Invoke-CachedInit -Key 'zoxide' -Sources @($_zoxideBin) -Generate {
        zoxide init powershell
    }
    Remove-Variable _zoxideBin -ErrorAction SilentlyContinue
} else {
    Write-Verbose "zoxide no instalado — cd funcionando en modo normal"
}

# ==============================================================================
# FZF (búsqueda difusa — Ctrl+R para historial como en bash)
# Instalación: winget install junegunn.fzf
# ==============================================================================

if (Get-Command fzf -ErrorAction SilentlyContinue) {
    # Ctrl+R: búsqueda en historial con fzf (igual que bash)
    Set-PSReadLineKeyHandler -Chord "Ctrl+r" -ScriptBlock {
        $lineas = @(Get-Content -LiteralPath (Get-PSReadLineOption).HistorySavePath -ErrorAction SilentlyContinue |
                    Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
        # Sin 'Sort-Object -Unique', que ordena alfabeticamente: se recorre de lo mas nuevo a
        # lo mas viejo quedandose con la primera vista de cada linea.
        $vistas = [System.Collections.Generic.HashSet[string]]::new()
        $historial = [System.Collections.Generic.List[string]]::new()
        for ($i = $lineas.Count - 1; $i -ge 0 -and $historial.Count -lt 5000; $i--) {
            if ($vistas.Add($lineas[$i])) { $historial.Add($lineas[$i]) }
        }
        # Sin --tac: la lista ya viene mas-reciente-primero.
        # --scheme=history + --tiebreak=index: mismo ranking que bash/zsh.
        $selected = $historial | fzf --no-sort --scheme=history --tiebreak=index `
                                     --height 40% --border --prompt "historial> "
        if ($selected) {
            [Microsoft.PowerShell.PSConsoleReadLine]::RevertLine()
            [Microsoft.PowerShell.PSConsoleReadLine]::Insert($selected)
        }
    }
} else {
    Write-Verbose "fzf no instalado — Ctrl+R usando PSReadLine básico"
}

# ==============================================================================
# PSREADLINE
# ==============================================================================

_TryImportModule PSReadLine -Quiet

if (Get-Module PSReadLine -ErrorAction SilentlyContinue) {
    try {
        Set-PSReadLineOption -PredictionSource HistoryAndPlugin -ErrorAction Stop
        Set-PSReadLineOption -PredictionViewStyle ListView -ErrorAction Stop
    } catch {
        # Ignorar errores en contextos no interactivos (ej: Claude Code)
    }
    Set-PSReadLineOption -EditMode Windows -ErrorAction SilentlyContinue
    Set-PSReadLineOption -MaximumHistoryCount 10000 -ErrorAction SilentlyContinue
    # -HistoryNoDuplicates solo afecta la navegacion; el archivo se deduplica mas abajo.
    Set-PSReadLineOption -HistoryNoDuplicates -ErrorAction SilentlyContinue
    Set-PSReadLineOption -BellStyle None -ErrorAction SilentlyContinue
    Set-PSReadLineOption -Colors @{
        Command              = '#C79BFF'
        Parameter            = '#7AB8FF'
        String               = '#86E89A'
        Variable             = '#FFDF61'
        Keyword              = '#C79BFF'
        Number               = '#FFDF61'
        Operator             = '#56B6C2'
        Type                 = '#7AB8FF'
        Member               = '#E8E0D4'
        Error                = '#FF7A7A'
        Comment              = '#6B5448'
        Default              = '#E8E0D4'
        Emphasis             = '#D4874E'
        InlinePrediction     = '#6B5448'
        ListPrediction       = '#A89890'
        ListPredictionSelected = "`e[48;2;58;46;42m"
    } -ErrorAction SilentlyContinue
    Set-PSReadLineKeyHandler -Chord "Ctrl+RightArrow" -Function AcceptNextSuggestionWord -ErrorAction SilentlyContinue
    Set-PSReadLineKeyHandler -Chord "Ctrl+Spacebar"   -Function MenuComplete -ErrorAction SilentlyContinue

    # --- Dedup del archivo de historial: queda la ocurrencia mas reciente de cada comando ---
    try {
        $histPath = (Get-PSReadLineOption).HistorySavePath
        if ($histPath -and (Test-Path -LiteralPath $histPath)) {
            $lines = @(Get-Content -LiteralPath $histPath -ErrorAction Stop)
            $seen = [System.Collections.Generic.HashSet[string]]::new()
            $keptRev = [System.Collections.Generic.List[string]]::new()
            for ($i = $lines.Count - 1; $i -ge 0; $i--) {
                $ln = $lines[$i]
                # No deduplicar lineas vacias ni continuaciones (backtick al final):
                # colapsarlas romperia comandos multilinea.
                if ([string]::IsNullOrWhiteSpace($ln) -or $ln.EndsWith('`')) {
                    $keptRev.Add($ln); continue
                }
                if ($seen.Add($ln)) { $keptRev.Add($ln) }
            }
            if ($keptRev.Count -lt $lines.Count) {
                $keptRev.Reverse()
                Set-Content -LiteralPath $histPath -Value $keptRev -Encoding UTF8 -ErrorAction Stop
            }
        }
    } catch {
        # En contextos raros (archivo bloqueado, sin permisos) no vale la pena romper el prompt.
    }
}

# FZF — colores Claude Code
if (Get-Command fzf -ErrorAction SilentlyContinue) {
    $env:FZF_DEFAULT_OPTS = (
        "--height 40% --border rounded --layout=reverse --prompt ' '" +
        " --color=bg+:#3A2E2A,bg:#1E1A18,spinner:#D4874E,hl:#C79BFF" +
        " --color=fg:#E8E0D4,header:#7AB8FF,info:#FFDF61,pointer:#D4874E" +
        " --color=marker:#86E89A,fg+:#E8E0D4,prompt:#D4874E,hl+:#E8935A" +
        " --color=border:#5C4A44,label:#A89890,query:#E8E0D4"
    )
}

# ==============================================================================
# EDITOR DE TERMINAL
# ==============================================================================

$env:EDITOR = 'nvim'
$env:VISUAL = 'nvim'
# Node no usa los certificados de Windows por defecto: detras del proxy de la empresa, npm falla sin esto.
$env:NODE_USE_SYSTEM_CA = '1'

# Sin telemetria de las CLI de desarrollo (cada una documenta su variable).
# DO_NOT_TRACK no va: en Claude Code tambien apaga los feature flags.
$env:WRANGLER_SEND_METRICS     = 'false'
$env:GH_TELEMETRY              = 'false'
$env:NEXT_TELEMETRY_DISABLED   = '1'
$env:ASTRO_TELEMETRY_DISABLED  = '1'
$env:VERCEL_TELEMETRY_DISABLED = '1'

Set-Alias vi   nvim
Set-Alias vim  nvim
Set-Alias nano nvim

# En Windows yazi no encuentra 'file' solo: se le pasa el de Git Bash.
if ($IsWindows -and -not $env:YAZI_FILE_ONE) {
    $_fileOne = Get-Command file.exe -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty Source
    if (-not $_fileOne) {
        $_gitFile = Join-Path $env:ProgramFiles 'Git\usr\bin\file.exe'
        if (Test-Path $_gitFile) { $_fileOne = $_gitFile }
    }
    if ($_fileOne) { $env:YAZI_FILE_ONE = $_fileOne }
}

# ==============================================================================
# RUTAS BASE
# ==============================================================================

# Atajos a las carpetas de contexto (las que definen la identidad git). Si tu
# vault usa otros nombres, agregalos aca igual: son solo variables para 'cd'.
$repos     = Join-Path $HOME 'repositorios'
$personal  = Join-Path $repos 'personal'
$work      = Join-Path $repos 'work'

# ==============================================================================
# UTILIDADES GENERALES
# ==============================================================================

Set-Alias openh open-here

<#
.SYNOPSIS abrir explorador aquí (alias: openh)
.EXAMPLE open-here
#>
function open-here {
    if ($IsWindows) {
        Start-Process explorer.exe (Get-Location)
    } elseif ($IsLinux) {
        Start-Process xdg-open -ArgumentList (Get-Location)
    } else {
        Start-Process open -ArgumentList (Get-Location)
    }
}

# El bloque de help va dentro del if, pegado a 'function y': dothelp exige que el
# <#...#> este inmediatamente antes del 'function'.
if (Get-Command yazi -ErrorAction SilentlyContinue) {
    <#
    .SYNOPSIS yazi con cd-on-exit (paridad con la funcion 'y' de bashrc/zshrc)
    .DESCRIPTION Lanza yazi y, al salir con 'q', deja el shell parado en el ultimo
    directorio navegado (yazi escribe el cwd en un temporal via --cwd-file).
    .EXAMPLE y [ruta]
    #>
    function y {
        $tmp = [System.IO.Path]::GetTempFileName()
        yazi $args --cwd-file="$tmp"
        $cwd = Get-Content -LiteralPath $tmp -ErrorAction SilentlyContinue
        if (-not [string]::IsNullOrEmpty($cwd) -and $cwd -ne $PWD.Path) {
            Set-Location -LiteralPath $cwd
        }
        Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue
    }
}

<#
.SYNOPSIS actualizar todo lo que winget no cubre, en un solo comando
.DESCRIPTION Espejo del update-all de bash/zsh (paridad). winget cubre la mayoria
de las apps; esta funcion suma npm (codex) y Claude Code (instalador nativo, NO
winget: el paquete winget publica cada version con unos dias de retraso).
lazyssh y lazysql (binarios GitHub) se actualizan re-corriendo el bootstrap.
.EXAMPLE update-all
#>
function update-all {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Host "==> winget (apps del sistema)" -ForegroundColor Cyan
        winget upgrade --all --accept-package-agreements --accept-source-agreements
        # opencode cambio de Id en winget: el viejo quedo en la 1.x y no recibe versiones. Como ya no
        # esta en el catalogo, se desinstala por la clave con que winget lo registro en Windows.
        $oldOpencode = Get-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SST.opencode_*',
            'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SST.opencode_*' -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($oldOpencode) {
            winget show --id Anomaly.OpenCode -e --accept-source-agreements *> $null
            if ($LASTEXITCODE -eq 0) { winget uninstall --product-code $oldOpencode.PSChildName }
            if ($LASTEXITCODE -eq 0) {
                winget install --id Anomaly.OpenCode -e --accept-package-agreements --accept-source-agreements
            }
            if ($LASTEXITCODE -ne 0) { Write-Warning "opencode no quedo actualizado. Si 'winget list opencode' no muestra Anomaly.OpenCode: winget install --id Anomaly.OpenCode -e" }
        }
    }
    if (Get-Command npm -ErrorAction SilentlyContinue) {
        Write-Host "==> npm (paquetes globales, p.ej. codex)" -ForegroundColor Cyan
        npm update -g
    }
    # Trae su propio auto-update, pero 'claude update' cubre el caso en que este
    # deshabilitado o la sesion vieja nunca se cerro. No hace nada si ya esta al dia.
    if (Get-Command claude -ErrorAction SilentlyContinue) {
        Write-Host "==> claude (Claude Code)" -ForegroundColor Cyan
        claude update
    }
    Write-Host "Listo. Nota: lazyssh y lazysql (binarios GitHub) se actualizan re-corriendo el bootstrap."
}

<#
.SYNOPSIS abrir directorio o archivo
.EXAMPLE open [ruta]
#>
function open {
    param([string[]]$f)

    # Sin argumentos abre el directorio actual (paridad con el 'open [ruta]' de
    # bash/zsh, que usa ${1:-.}): antes no hacia nada en silencio.
    if (-not $f) { $f = @('.') }
    foreach ($p in $f) {
        if (Test-Path -LiteralPath $p) {
            $i = Get-Item -LiteralPath $p
            if ($i.PSIsContainer) {
                if ($IsWindows) {
                    Start-Process explorer.exe $p
                } elseif ($IsLinux) {
                    Start-Process xdg-open -ArgumentList $p
                } else {
                    Start-Process open -ArgumentList $p
                }
            } else {
                Invoke-Item -LiteralPath $p
            }
        } else {
            Write-Error "No existe: $p"
        }
    }
}

<#
.SYNOPSIS editar archivo (VSCode si existe, sino Notepad)
.EXAMPLE edit <archivo>
#>
function edit {
    param([Parameter(Mandatory)][string]$File)

    if (Get-Command code -ErrorAction SilentlyContinue) {
        code $File
    } else {
        notepad $File
    }
}

<#
.SYNOPSIS limpiar el historial de PSReadLine (todo o por patron)
.DESCRIPTION Espejo del clear-history de bash/zsh (paridad). Sin args vacia TODO el
historial (con confirmacion); con un patron borra solo las lineas que lo contengan
(util si pegaste un token/secreto). Opera sobre el archivo de PSReadLine
(HistorySavePath) y limpia la sesion actual. Nota: 'Clear-History' nativo de
PowerShell solo vacia la sesion, no el archivo; por eso esta funcion lo reemplaza.
.EXAMPLE clear-history [texto]    # sin args vacia todo (pregunta y/N)
.EXAMPLE clear-history AWS_SECRET # borra solo lineas con ese texto
#>
function clear-history {
    param([string]$Pattern)

    $hist = (Get-PSReadLineOption).HistorySavePath
    if (-not $hist -or -not (Test-Path -LiteralPath $hist)) {
        Write-Host "No se encontro el archivo de historial de PSReadLine."
        return
    }

    # Un -Pattern vacio (variable sin definir) no es 'sin args': abortar en vez de vaciar todo.
    if ($PSBoundParameters.ContainsKey('Pattern') -and [string]::IsNullOrEmpty($Pattern)) {
        Write-Host "clear-history: el patron esta vacio (variable sin definir?). Abortado." -ForegroundColor Red
        Write-Host "  Para vaciar TODO el historial, corre 'clear-history' sin argumentos." -ForegroundColor Red
        return
    }

    # Salvaguarda 2: el placeholder del formato sin editar (paridad con bash/zsh).
    if ($Pattern -match '^\[.*\]$' -or $Pattern -match '^<.*>$') {
        Write-Host "clear-history: '$Pattern' parece el placeholder del formato, no un texto real." -ForegroundColor Red
        Write-Host "  Uso: clear-history [texto]   (ej: clear-history TOKEN)" -ForegroundColor Red
        return
    }

    if ($Pattern) {
        # Patron literal y case-sensitive: con -like un token con * ? [ ] borraria de mas.
        $lineas   = @(Get-Content -LiteralPath $hist)
        $kept     = @($lineas | Where-Object { -not $_.Contains($Pattern) })
        $borradas = $lineas.Count - $kept.Count
        if ($borradas -eq 0) {
            Write-Host "Historial: ninguna linea contiene '$Pattern'. Nada que borrar."
            return
        }
        # ClearHistory() vacia todo el historial en memoria: hay que re-agregar lo conservado.
        $style = (Get-PSReadLineOption).HistorySaveStyle
        try {
            # SaveNothing mientras se re-agrega: con SaveIncrementally cada
            # AddToHistory apendea al archivo y lo duplicaria.
            Set-PSReadLineOption -HistorySaveStyle SaveNothing
            [Microsoft.PowerShell.PSConsoleReadLine]::ClearHistory()
            foreach ($l in $kept) { [Microsoft.PowerShell.PSConsoleReadLine]::AddToHistory($l) }
        } catch {
            # AddToHistory necesita el PSReadLine de una sesion interactiva.
            Write-Host "  (no se pudo recargar el historial en memoria; reabri la terminal)" -ForegroundColor DarkYellow
        } finally {
            Set-PSReadLineOption -HistorySaveStyle $style
        }
        # Se escribe al final para que el archivo sea autoritativo pase lo que
        # pase con el re-agregado. WriteAllLines: UTF-8 sin BOM, como PSReadLine.
        [System.IO.File]::WriteAllLines($hist, $kept)
        Write-Host "Historial: borradas $borradas linea(s) que contenian '$Pattern'."
    } else {
        $ans = Read-Host "Vaciar TODO el historial ($hist)? [y/N]"
        if ($ans -eq 'y' -or $ans -eq 'Y') {
            Clear-Content -LiteralPath $hist
            [Microsoft.PowerShell.PSConsoleReadLine]::ClearHistory()
            Write-Host "Historial vaciado."
        } else {
            Write-Host "Cancelado."
        }
    }
}

<#
.SYNOPSIS abrir el archivo de historial en el editor
.DESCRIPTION Espejo del edit-history de bash/zsh (paridad). Reusa la funcion
'edit' (VSCode si esta, si no Notepad). PowerShell guarda el historial en el
archivo de PSReadLine (HistorySavePath). Ojo: la sesion actual reescribe el
archivo al salir, asi que editarlo en vivo puede pisarse con lo que tipees.
.EXAMPLE edit-history
#>
function edit-history {
    $hist = (Get-PSReadLineOption).HistorySavePath
    if (-not $hist -or -not (Test-Path -LiteralPath $hist)) {
        Write-Host "No se encontro el archivo de historial de PSReadLine."
        return
    }
    edit $hist
}

<#
.SYNOPSIS reiniciar el shell actual (relee el perfil)
.DESCRIPTION Espejo del reload de bash/zsh (paridad). PowerShell no tiene 'exec':
lanza un pwsh nuevo en la misma ventana y, al salir de ese, cierra el viejo
(un '. $PROFILE' dentro de una funcion no afecta a quien la llamo).
.EXAMPLE reload
#>
function reload {
    & (Get-Process -Id $PID).Path -NoLogo
    exit
}

<#
.SYNOPSIS limpiar la basura regenerable de ~/.claude (historial, caches, sesiones huerfanas)
.DESCRIPTION Espejo del claude-clean de bash/zsh (paridad). Muestra que borraria y cuanto
libera, y pide confirmacion. NUNCA toca CLAUDE.md, settings*, keybindings, .credentials.json,
skills/, plugins/ ni la memoria (projects/*/memory/). Las conversaciones (projects/*/*.jsonl)
solo se tocan con -Days N. Respeta CLAUDE_CONFIG_DIR.
.EXAMPLE claude-clean -DryRun       # solo mostrar
.EXAMPLE claude-clean -Days 14 -Yes # ademas borra conversaciones de mas de 14 dias, sin preguntar
#>
function claude-clean {
    param([switch]$DryRun, [switch]$Yes, [int]$Days = 0)

    $dir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME '.claude' }
    if (-not (Test-Path -LiteralPath $dir)) {
        Write-Host "claude-clean: no existe $dir" -ForegroundColor Red
        return
    }
    $targets = [System.Collections.Generic.List[string]]::new()

    # Regenerables: Claude los vuelve a crear cuando los necesita.
    foreach ($p in 'history.jsonl', 'stats-cache.json', 'file-history', 'paste-cache',
                   'shell-snapshots', 'session-env',
                   'plugins\plugin-catalog-cache.json', 'plugins\plugin-directory-cache-v2.json') {
        $full = Join-Path $dir $p
        if (Test-Path -LiteralPath $full) { $targets.Add($full) }
    }
    # Backups de ~/.claude.json: todos menos el mas reciente.
    Get-ChildItem -LiteralPath (Join-Path $dir 'backups') -Force -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -Skip 1 |
        ForEach-Object { $targets.Add($_.FullName) }
    # Registros de sesion (<pid>.json + <pid>.*.key) cuyo proceso ya no existe.
    $sesDir = Join-Path $dir 'sessions'
    Get-ChildItem -LiteralPath $sesDir -Filter '*.json' -File -ErrorAction SilentlyContinue | ForEach-Object {
        $procId = $_.BaseName -as [int]
        if ($procId -and -not (Get-Process -Id $procId -ErrorAction SilentlyContinue)) {
            $targets.Add($_.FullName)
            Get-ChildItem -LiteralPath $sesDir -Filter "$($_.BaseName).*.key" -File -ErrorAction SilentlyContinue |
                ForEach-Object { $targets.Add($_.FullName) }
        }
    }
    # Conversaciones viejas (y su carpeta de adjuntos): solo si se pidio -Days.
    if ($Days -gt 0) {
        $limite = (Get-Date).AddDays(-$Days)
        Get-ChildItem -LiteralPath (Join-Path $dir 'projects') -Directory -ErrorAction SilentlyContinue | ForEach-Object {
            Get-ChildItem -LiteralPath $_.FullName -Filter '*.jsonl' -File |
                Where-Object { $_.LastWriteTime -lt $limite } | ForEach-Object {
                    $targets.Add($_.FullName)
                    $adj = Join-Path $_.DirectoryName $_.BaseName
                    if (Test-Path -LiteralPath $adj -PathType Container) { $targets.Add($adj) }
                }
        }
    }

    if ($targets.Count -eq 0) {
        Write-Host "Nada que limpiar en $dir."
        return
    }
    Write-Host "Se borraria de ${dir}:"
    $totalKb = 0
    foreach ($t in $targets) {
        $item = Get-Item -LiteralPath $t -Force
        $bytes = if ($item.PSIsContainer) {
            (Get-ChildItem -LiteralPath $t -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
        } else { $item.Length }
        $kb = [math]::Ceiling([double]$bytes / 1KB)
        $totalKb += $kb
        '  {0,8} KB  {1}' -f $kb, $t.Substring($dir.Length).TrimStart('\', '/') | Write-Host
    }
    Write-Host ("Total: {0} elemento(s), {1:N1} MB." -f $targets.Count, ($totalKb / 1024))
    if (Get-Process -Name claude -ErrorAction SilentlyContinue) {
        Write-Host "Aviso: hay sesiones de Claude abiertas; lo que usen ahora puede regenerarse."
    }

    if ($DryRun) {
        Write-Host "(dry-run: no se borro nada)"
        return
    }
    if (-not $Yes) {
        $ans = Read-Host 'Borrar? [y/N]'
        if ($ans -notmatch '^[yY]') { Write-Host "Cancelado."; return }
    }
    foreach ($t in $targets) { Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue }
    Write-Host ("Listo: liberados ~{0:N1} MB." -f ($totalKb / 1024))
}

# ==============================================================================
# ATAJOS LINUX
# ==============================================================================

<#
.SYNOPSIS escribir texto con LF
.EXAMPLE echolf "hola mundo" > archivo.txt
#>
function echolf {
    param([Parameter(ValueFromRemainingArguments=$true)][string[]]$Text)
    [Console]::Out.WriteLine(($Text -join " ") -replace "`r?`n","`n")
}

<#
.SYNOPSIS listar simple (sin ocultos)
.EXAMPLE lss
#>
function lss {
    $w      = [Console]::BufferWidth
    $it     = @(Get-ChildItem -Name | Where-Object { -not $_.StartsWith('.') } | Sort-Object -CaseSensitive)
    if (!$it) { return }
    $minCol  = 2
    $maxColW = 30
    $colw    = [Math]::Min($maxColW, $w / $minCol)
    $cols    = [Math]::Max([Math]::Floor($w / $colw), $minCol)
    $rows    = [Math]::Ceiling($it.Count / $cols)

    for ($r = 0; $r -lt $rows; $r++) {
        $line = ""
        for ($c = 0; $c -lt $cols; $c++) {
            $i = $r + $c * $rows
            if ($i -lt $it.Count) {
                $n = $it[$i]
                if ($n.Length -gt $colw - 2) { $n = $n.Substring(0, $colw - 3) + '…' }
                $line += $n.PadRight($colw)
            }
        }
        $line
    }
}

<#
.SYNOPSIS listar simple con ocultos
.EXAMPLE la
#>
function la {
    $w    = [Console]::BufferWidth
    $it   = @(Get-ChildItem -Name -Force | Sort-Object -CaseSensitive)
    if (!$it) { return }
    $max  = ($it | ForEach-Object { $_.Length } | Measure-Object -Maximum).Maximum
    $colw = [Math]::Max([Math]::Min($max + 2, $w), 2)
    $cols = [Math]::Max([Math]::Floor($w / $colw), 1)
    $rows = [Math]::Ceiling($it.Count / $cols)

    for ($r = 0; $r -lt $rows; $r++) {
        $line = ""
        for ($c = 0; $c -lt $cols; $c++) {
            $i = $r + $c * $rows
            if ($i -lt $it.Count) {
                $n = $it[$i]
                if ($n.Length -gt $colw - 2) { $n = $n.Substring(0, $colw - 3) + '…' }
                $line += $n.PadRight($colw)
            }
        }
        $line
    }
}

<#
.SYNOPSIS listar detalles
.EXAMPLE ll
#>
function ll {
    _Ensure-TerminalIcons
    Get-ChildItem -Force | Sort-Object @{e='PSIsContainer';Descending=$true},Name
}

<#
.SYNOPSIS crear o actualizar archivo (touch)
.EXAMPLE touch archivo1 archivo2
#>
function touch {
    param([Parameter(ValueFromRemainingArguments=$true)][string[]]$Path)
    foreach ($p in $Path) {
        $targets = @(Get-ChildItem $p -ErrorAction SilentlyContinue)
        if (-not $targets) {
            New-Item -ItemType File -Path $p -Force | Out-Null
            $targets = Get-Item $p
        }
        foreach ($t in $targets) { $t.LastWriteTime = Get-Date }
    }
}

<#
.SYNOPSIS cambiar directorio con soporte a "cd -"
.EXAMPLE cd path | cd -
#>
function cd {
    param([string]$Path)

    if ($Path -eq '-') {
        if ($global:OLDPWD) {
            $tmp = $PWD
            Microsoft.PowerShell.Management\Set-Location $global:OLDPWD
            $global:OLDPWD = $tmp
        } else {
            Write-Warning "No hay directorio anterior."
        }
    } elseif ([string]::IsNullOrWhiteSpace($Path)) {
        Microsoft.PowerShell.Management\Set-Location $HOME
    } else {
        $global:OLDPWD = $PWD
        Microsoft.PowerShell.Management\Set-Location $Path
    }
}
$global:OLDPWD = $PWD

<#
.SYNOPSIS definir variable de entorno (export)
.EXAMPLE export VAR=valor
#>
function export {
    foreach ($exp in $args) {
        $parts = $exp -split '=', 2
        if ($parts.Count -eq 2 -and $parts[0] -match '^[A-Za-z_][A-Za-z0-9_]*$') {
            Set-Item "Env:$($parts[0])" $parts[1]
        } else {
            Write-Error "Uso: export VAR=valor"
        }
    }
}

<#
.SYNOPSIS eliminar variable de entorno (unset)
.EXAMPLE unset VAR1 VAR2
#>
function unset {
    foreach ($name in $args) {
        if (Test-Path Env:$name) {
            Remove-Item Env:$name -ErrorAction SilentlyContinue
        } else {
            Write-Warning "Variable no encontrada: $name"
        }
    }
}

<#
.SYNOPSIS buscar texto (grep)
.EXAMPLE grep "error" .\*.log -r -i
#>
function grep {
    param(
        [string]$Pattern,
        [string[]]$Path = @('-'),
        [switch]$r,
        [switch]$i,
        [switch]$n,
        [switch]$o
    )

    $o2 = @{ Pattern = $Pattern }
    if ($Path -ne @('-')) { $o2.Path = $Path } else { $o2.InputObject = $input }
    if ($r) { $o2.Recurse = $true }
    $o2.CaseSensitive = -not $i

    $res = Select-String @o2
    if ($o) { $res.Matches.Value }
    else    { if ($n) { $res } else { $res | ForEach-Object { $_.Line } } }
}

<#
.SYNOPSIS emula find de Linux
.EXAMPLE find . -type d -name "mi-carpeta"
#>
function find {
    param(
        [string]$path = '.',
        [string]$name = '*',
        [string]$type
    )

    $it = Get-ChildItem -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue -Filter $name
    if ($type -eq 'f')    { $it = $it | Where-Object { -not $_.PSIsContainer } }
    elseif ($type -eq 'd'){ $it = $it | Where-Object { $_.PSIsContainer } }
    $it
}

<#
.SYNOPSIS primeras líneas (head)
.EXAMPLE head .\log.txt -n 20
#>
function head {
    param([string]$p, [int]$n = 10)
    Get-Content -LiteralPath $p -TotalCount $n
}

<#
.SYNOPSIS últimas líneas (tail)
.EXAMPLE tail .\log.txt -n 50
#>
function tail {
    param([string]$p, [int]$n = 10)
    Get-Content -LiteralPath $p -Tail $n
}

<#
.SYNOPSIS seguir archivo (tail -f)
.EXAMPLE tailf .\app.log
#>
function tailf {
    param([string]$p, [int]$n = 50)
    Get-Content -LiteralPath $p -Tail $n -Wait
}

<#
.SYNOPSIS ruta de comando (which)
.EXAMPLE which nvim
#>
function which {
    param([string]$name)
    (Get-Command $name -ErrorAction SilentlyContinue).Source
}

<#
.SYNOPSIS mkdir -p
.EXAMPLE mkdirp .\a\b\c
#>
function mkdirp {
    param([string]$p)
    New-Item -ItemType Directory -Path $p -Force | Out-Null
}

Set-Alias r  rmrf
Set-Alias rf rmrf

<#
.SYNOPSIS rm -rf (mata procesos que corran DESDE el path antes de borrar)
.EXAMPLE rmrf .\build .\dist
#>
function rmrf {
    param([string[]]$p)

    foreach ($path in $p) {
        # Ruta absoluta: solo se matan procesos cuyo ejecutable vive dentro de ese directorio.
        $full = (Resolve-Path -LiteralPath $path -ErrorAction SilentlyContinue).Path
        if ($full) {
            $prefix = $full.TrimEnd('\') + '\'
            Get-Process | Where-Object {
                $_.Path -and $_.Path.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)
            } | Stop-Process -Force -ErrorAction SilentlyContinue | Out-Null
        }
    }
    Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction SilentlyContinue
}

<#
.SYNOPSIS ver archivo (cat)
.EXAMPLE cat .\README.md
#>
function cat {
    param([string[]]$p)
    Get-Content -LiteralPath $p
}

<#
.SYNOPSIS paginador tipo less
.EXAMPLE less .\README.md
#>
function less {
    param([string]$p)
    Get-Content -LiteralPath $p | more
}

# ==============================================================================
# GIT HELPERS
# ==============================================================================

Set-Alias g git

<#
.SYNOPSIS git clone
.EXAMPLE gcl <url>
#>
function gcl {
    param([string]$url, [string]$dir)
    if ($dir) { git clone $url $dir } else { git clone $url }
}

<#
.SYNOPSIS git status
.EXAMPLE gs
#>
function gs { git status }

<#
.SYNOPSIS git status corto
.EXAMPLE gst
#>
function gst { git status -sb }

<#
.SYNOPSIS git log gráfico corto
.EXAMPLE glo
#>
function glo { git log --oneline --graph --decorate -n 30 }

<#
.SYNOPSIS git log gráfico completo
.EXAMPLE glg
#>
function glg { git log --oneline --graph --all --decorate }

<#
.SYNOPSIS git commit -m
.EXAMPLE gcmm "mensaje"
#>
function gcmm {
    param([string]$m)
    git commit -m $m
}

<#
.SYNOPSIS git checkout
.EXAMPLE gco rama
#>
function gco {
    param($b)
    git checkout $b
}

<#
.SYNOPSIS git checkout -b
.EXAMPLE gnew rama
#>
function gnew {
    param([string]$b)
    git checkout -b $b
}

<#
.SYNOPSIS git switch (crea rama si no existe local ni remota)
.EXAMPLE gsw rama
#>
function gsw {
    param([string]$b)

    git fetch --prune *> $null
    git show-ref --verify --quiet "refs/heads/$b" `
        && git switch $b `
        || (git show-ref --verify --quiet "refs/remotes/origin/$b" `
            && git switch -t "origin/$b" `
            || git switch -c $b)
}

<#
.SYNOPSIS git branch -vv
.EXAMPLE gbr
#>
function gbr { git branch -vv }

<#
.SYNOPSIS git branch -a -vv
.EXAMPLE gbra
#>
function gbra { git branch -a -vv }

<#
.SYNOPSIS git remote -v
.EXAMPLE grls
#>
function grls { git remote -v }

<#
.SYNOPSIS git remote add / listar
.EXAMPLE grem origin url
#>
function grem {
    param([string]$name, [string]$url)
    if ($name -and $url) { git remote add $name $url } else { git remote -v }
}

<#
.SYNOPSIS git remote set-url
.EXAMPLE grurl origin url
#>
function grurl {
    param([string]$name, [string]$url)
    git remote set-url $name $url
}

<#
.SYNOPSIS set upstream de la rama actual
.EXAMPLE gup
#>
function gup {
    $b = git rev-parse --abbrev-ref HEAD
    git branch --set-upstream-to=origin/$b $b
}

<#
.SYNOPSIS push inicial con tracking
.EXAMPLE gpsu
#>
function gpsu {
    $b = git rev-parse --abbrev-ref HEAD
    git push -u origin $b
}

<#
.SYNOPSIS sync limpio (fetch + pull rebase + autostash)
.EXAMPLE gsync
#>
function gsync {
    git fetch --all --prune
    git pull --rebase --autostash
}

<#
.SYNOPSIS borra branches locales cuyo remote tracking ya no existe
.DESCRIPTION fetch --prune y luego elimina los branches en estado "[gone]"
.EXAMPLE gcleanbranches
#>
function gcleanbranches {
    git fetch --prune
    $gone = git branch -vv | Where-Object { $_ -match '\[[^\]]*: gone\]' } |
            ForEach-Object { ($_ -replace '^\*?\s+', '' -split '\s+')[0] }
    if (-not $gone) {
        Write-Host "Sin branches para limpiar." -ForegroundColor DarkGray
        return
    }
    foreach ($b in $gone) {
        git branch -d $b
    }
}

# Alias de PowerShell que chocan con los de git de bash/zsh (gc = Get-Content,
# gcb = Get-Clipboard, gcm = Get-Command, gl = Get-Location, gp = Get-ItemProperty):
# un alias le gana a una función, así que se sacan para que rija la versión git.
foreach ($a in 'gc', 'gcb', 'gcm', 'gl', 'gp') {
    Remove-Item "Alias:$a" -Force -ErrorAction SilentlyContinue
}

<#
.SYNOPSIS git add
.EXAMPLE ga archivo
#>
function ga { git add @args }

<#
.SYNOPSIS git commit
.EXAMPLE gc
#>
function gc { git commit @args }

<#
.SYNOPSIS git commit -m
.EXAMPLE gcm "mensaje"
#>
function gcm { git commit -m @args }

<#
.SYNOPSIS git commit --amend
.EXAMPLE gca
#>
function gca { git commit --amend @args }

<#
.SYNOPSIS git commit --amend -m
.EXAMPLE gcam "mensaje"
#>
function gcam { git commit --amend -m @args }

<#
.SYNOPSIS git checkout -b
.EXAMPLE gcb rama
#>
function gcb { git checkout -b @args }

<#
.SYNOPSIS git log gráfico corto
.EXAMPLE gl
#>
function gl { git log --oneline --graph --decorate -n 15 @args }

<#
.SYNOPSIS git pull
.EXAMPLE gpl
#>
function gpl { git pull @args }

<#
.SYNOPSIS git push
.EXAMPLE gp
#>
function gp { git push @args }

<#
.SYNOPSIS git push --force-with-lease
.EXAMPLE gpf
#>
function gpf { git push --force-with-lease @args }

<#
.SYNOPSIS git push origin
.EXAMPLE gpo rama
#>
function gpo { git push origin @args }

<#
.SYNOPSIS git branch
.EXAMPLE gb
#>
function gb { git branch @args }

<#
.SYNOPSIS git branch -d
.EXAMPLE gbd rama
#>
function gbd { git branch -d @args }

<#
.SYNOPSIS git stash
.EXAMPLE gsta
#>
function gsta { git stash @args }

<#
.SYNOPSIS git stash pop
.EXAMPLE gstp
#>
function gstp { git stash pop @args }

<#
.SYNOPSIS git reset HEAD
.EXAMPLE grh archivo
#>
function grh { git reset HEAD @args }

<#
.SYNOPSIS git reset --soft
.EXAMPLE grs HEAD~1
#>
function grs { git reset --soft @args }

<#
.SYNOPSIS commit --fixup (HEAD por defecto)
.EXAMPLE gfixup abc123
#>
function gfixup {
    param([string]$commit = 'HEAD')
    git commit --fixup $commit
}

<#
.SYNOPSIS deshace el último commit y conserva los cambios
.EXAMPLE gundo
#>
function gundo { git reset --soft HEAD~1 }

<#
.SYNOPSIS borra archivos sin trackear (muestra preview y pide confirmación)
.EXAMPLE gclean
#>
function gclean {
    Write-Host "Archivos que se eliminarian:"
    git clean -fd --dry-run
    $confirm = Read-Host "Continuar? [y/N]"
    if ($confirm -match '^[yY]$') { git clean -fd }
}

<#
.SYNOPSIS borra branches locales ya mergeadas (salvo main, master y develop)
.EXAMPLE gprune
#>
function gprune {
    git fetch --prune
    git branch --merged | Where-Object { $_ -notmatch '^\*|\b(main|master|develop)\b' } |
        ForEach-Object { git branch -d $_.Trim() }
}

# ==============================================================================
# PUERTOS (dev workflow)
# ==============================================================================

<#
.SYNOPSIS lista el proceso escuchando en un puerto
.EXAMPLE port 3000
#>
function port {
    param([Parameter(Mandatory=$true)][int]$Port)
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if (-not $conns) {
        Write-Host "Nada escuchando en puerto $Port" -ForegroundColor DarkGray
        return
    }
    $conns | ForEach-Object {
        $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
        [pscustomobject]@{
            Port = $_.LocalPort
            PID  = $_.OwningProcess
            Name = if ($proc) { $proc.ProcessName } else { '<desconocido>' }
        }
    } | Format-Table -AutoSize
}

<#
.SYNOPSIS mata el proceso que escucha en un puerto
.EXAMPLE killport 3000
#>
function killport {
    param([Parameter(Mandatory=$true)][int]$Port)
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if (-not $conns) {
        Write-Host "Nada escuchando en puerto $Port" -ForegroundColor DarkGray
        return
    }
    $conns | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object {
        Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue
        Write-Host "Killed PID $_ (puerto $Port)" -ForegroundColor DarkYellow
    }
}

<#
.SYNOPSIS mata procesos en puertos comunes de desarrollo
.EXAMPLE killdev
#>
function killdev {
    $devPorts = @(3000, 3001, 4200, 5173, 8080, 8090, 8443)
    foreach ($p in $devPorts) { killport $p }
}

<#
.SYNOPSIS espeja ~/repositorios en el OneDrive de la empresa (respaldo manual)
.EXAMPLE backup-repos
#>
function backup-repos {
    if (-not $env:OneDriveCommercial) {
        Write-Host 'No hay OneDrive de empresa ($env:OneDriveCommercial vacío)' -ForegroundColor Red
        return
    }
    $source = Join-Path $HOME 'repositorios'
    $target = Join-Path $env:OneDriveCommercial 'Respaldos\repositorios'
    # Solo lo regenerable queda afuera: .git y los *.local.md viajan.
    # /MIR también borra en el destino lo que ya no existe en el origen.
    robocopy $source $target /MIR /XD node_modules .venv target __pycache__ .next artefactos /R:1 /W:1 /NFL /NDL /NP
    # robocopy: menos de 8 es éxito (1 = copió archivos).
    if ($LASTEXITCODE -lt 8) {
        Write-Host "Respaldo listo en $target" -ForegroundColor Green
    } else {
        Write-Host "robocopy falló (código $LASTEXITCODE)" -ForegroundColor Red
    }
}

# ==============================================================================
# ACTIVE DIRECTORY (reemplazo de `net user <usuario> /domain`)
# ==============================================================================

<#
.SYNOPSIS (interna) traduce logonHours de AD a franjas por día en hora local
.EXAMPLE Format-ADLogonHours $u.logonHours
#>
function Format-ADLogonHours {
    param([byte[]]$Bytes)
    if (-not $Bytes -or -not ($Bytes -ne 255).Count) { return 'Sin restricción' }
    # 168 bits, uno por hora de la semana desde el domingo 00:00 UTC (bit menos significativo primero)
    $offset = [int][TimeZoneInfo]::Local.BaseUtcOffset.TotalHours
    $dias = 'Dom','Lun','Mar','Mie','Jue','Vie','Sab'
    $(foreach ($d in 0..6) {
        # el día como cadena de 24 '1'/'0'; cada racha de '1' es una franja permitida
        $horas = -join (0..23 | ForEach-Object {
            $bit = (($d * 24 + $_ - $offset) % 168 + 168) % 168
            [int][bool]($Bytes[$bit -shr 3] -band (1 -shl ($bit % 8)))
        })
        $franjas = [regex]::Matches($horas, '1+') | ForEach-Object { '{0:00}-{1:00}' -f $_.Index, ($_.Index + $_.Length) }
        '{0} {1}' -f $dias[$d], ($franjas ? ($franjas -join ', ') : 'bloqueado')
    }) -join "`n"
}

<#
.SYNOPSIS datos de un usuario de AD y todos sus grupos (requiere RSAT); acepta usuario o email
.EXAMPLE aduser jperez
.EXAMPLE aduser jperez@empresa.com
#>
function aduser {
    param([Parameter(Mandatory=$true)][string]$Usuario)
    $props = 'DisplayName','Description','EmailAddress','Title','Department','Manager','whenCreated',
        'LockedOut','AccountExpirationDate','PasswordLastSet','PasswordNeverExpires','CannotChangePassword',
        'msDS-UserPasswordExpiryTimeComputed','badPwdCount','LastBadPasswordAttempt','LastLogonDate',
        'LogonWorkstations','logonHours','ScriptPath','ProfilePath','HomeDirectory'
    # proxyAddresses cubre los alias de correo, no solo el principal
    $usuarios = Get-ADUser -Properties $props -Filter ("sAMAccountName -eq '$Usuario' -or mail -eq '$Usuario'" +
        " -or UserPrincipalName -eq '$Usuario' -or proxyAddresses -eq 'smtp:$Usuario'")
    if (-not $usuarios) { Write-Host "Ningún usuario con usuario o email $Usuario" -ForegroundColor DarkYellow; return }
    # los metadatos de replicación se piden a un DC concreto, no al nombre del dominio
    $dc = (Get-ADDomainController -Discover).HostName[0]
    $usuarios |
      Select-Object SamAccountName,DisplayName,EmailAddress,Title,Department,
        @{n='Manager'; e={ $_.Manager -replace '^CN=(.+?),(OU|CN|DC)=.*', '$1' }},
        Description,whenCreated,Enabled,
        # AD no guarda historial de inhabilitaciones: solo cuándo cambió userAccountControl y cuántas veces
        @{n='UltimoCambioEstado'; e={
            $meta = Get-ADReplicationAttributeMetadata $_ -Server $dc -Properties userAccountControl
            '{0} (versión {1})' -f $meta.LastOriginatingChangeTime, $meta.Version }},
        LockedOut,AccountExpirationDate,PasswordLastSet,
        @{n='PasswordExpires'; e={ if ($_.PasswordNeverExpires) { 'Nunca' } else { [datetime]::FromFileTime($_.'msDS-UserPasswordExpiryTimeComputed') } }},
        CannotChangePassword,badPwdCount,LastBadPasswordAttempt,LastLogonDate,LogonWorkstations,
        @{n='LogonHours'; e={ Format-ADLogonHours $_.logonHours }},
        ScriptPath,ProfilePath,HomeDirectory,
        @{n='Grupos'; e={ ((Get-ADPrincipalGroupMembership $_).Name | Sort-Object) -join ', ' }} |
      Format-List
}

<#
.SYNOPSIS datos y miembros directos de un grupo de AD (requiere RSAT); acepta nombre exacto o con comodín *
.EXAMPLE adgroup SMG-TEC-web-app-clientes-afiliados-devs
.EXAMPLE adgroup 'SMG-TEC-web-app-clientes-afiliados-*'
.EXAMPLE adgroup 'Gitlab Corporativo' -SoloConteo
#>
function adgroup {
    param(
        [Parameter(Mandatory=$true)][string]$Grupo,
        [switch]$SoloConteo
    )
    $patron = $Grupo -replace "'", "''"
    $grupos = Get-ADGroup -Properties Description,ManagedBy,whenCreated `
        -Filter "sAMAccountName -like '$patron' -or Name -like '$patron'"
    if (-not $grupos) { Write-Host "Ningún grupo con nombre $Grupo" -ForegroundColor DarkYellow; return }
    $ficha = foreach ($g in $grupos | Sort-Object Name) {
        # memberOf (y no la propiedad Member del grupo) para no toparse con el tope de valores por consulta en grupos grandes
        $miembros = @(Get-ADObject -LDAPFilter "(memberOf=$($g.DistinguishedName))" -Properties sAMAccountName,displayName)
        [pscustomobject]@{
            Grupo       = $g.Name
            Descripcion = $g.Description
            Responsable = $g.ManagedBy -replace '^CN=(.+?),(OU|CN|DC)=.*', '$1'
            Creado      = $g.whenCreated
            Miembros    = $miembros.Count
            _Detalle    = $miembros
        }
    }
    if (@($ficha).Count -gt 1) {
        $ficha | Format-Table Grupo,Miembros,Responsable,Creado,Descripcion -AutoSize
        return
    }
    $ficha | Format-List Grupo,Descripcion,Responsable,Creado,Miembros
    if (-not $SoloConteo) {
        $ficha._Detalle | Sort-Object displayName |
          Select-Object @{n='Usuario'; e={ $_.sAMAccountName }}, @{n='Nombre'; e={ $_.displayName }}, @{n='Tipo'; e={ $_.objectClass }} |
          Format-Table -AutoSize
    }
}

# ==============================================================================
# GIT — CLONE + PERFILES DE IDENTIDAD
# ==============================================================================

# Las identidades viven en el vault; el bootstrap las copia a ~/.config/git-identities.ps1.
$script:GitIdentities     = @{}
$script:GitHostAliases    = @{}
$script:GitSshAliases     = @{}
$script:GitProfileRemotes = @()
$_giFile = Join-Path ($env:XDG_CONFIG_HOME ?? (Join-Path $HOME '.config')) 'git-identities.ps1'
if (Test-Path -LiteralPath $_giFile) {
    . $_giFile
    if ($GitIdentities)     { $script:GitIdentities     = $GitIdentities }
    if ($GitHostAliases)    { $script:GitHostAliases    = $GitHostAliases }
    if ($GitSshAliases)     { $script:GitSshAliases     = $GitSshAliases }
    if ($GitProfileRemotes) { $script:GitProfileRemotes = $GitProfileRemotes }
}

<#
.SYNOPSIS (interna) resuelve nombre/email de un perfil git
.EXAMPLE Resolve-GitIdentity <perfil>
#>
function Resolve-GitIdentity {
    param([string]$Perfil)
    if ($script:GitIdentities.Count -eq 0) {
        throw "Identidades git no cargadas (falta el vault: $_giFile)"
    }
    if (-not $script:GitIdentities.ContainsKey($Perfil)) {
        throw "Perfil desconocido: $Perfil. Validos: $($script:GitIdentities.Keys -join ', ')"
    }
    return $script:GitIdentities[$Perfil]
}

<#
.SYNOPSIS (interna) extrae el host de una URL de git
.EXAMPLE Get-GitUrlHost git@gitlab.com-xxx:grupo/repo.git
#>
function Get-GitUrlHost {
    param([string]$Url)
    if ($Url -match '^[a-zA-Z][\w+.-]*://(?:[^@/]+@)?([^/:]+)') { return $Matches[1] }
    if ($Url -match '^[^/]*@([^:]+):')                          { return $Matches[1] }
    return ''
}

<#
.SYNOPSIS (interna) deduce el perfil de identidad git de un remoto/carpeta
.EXAMPLE Resolve-GitProfileGuess -Url git@gitlab.com-xxx:g/r.git -Dir C:\repos\work\r
#>
function Resolve-GitProfileGuess {
    param([string]$Url, [string]$Dir)

    # 1. Host-alias del remoto: es la senal exacta (el alias ya elige la clave
    #    SSH y por lo tanto la identidad).
    $urlHost = Get-GitUrlHost $Url
    if ($urlHost) {
        foreach ($entry in $script:GitProfileRemotes) {
            if ((Get-GitUrlHost $entry.url) -eq $urlHost) {
                return @{ profile = $entry.profile; source = "host-alias del remoto ($urlHost)" }
            }
        }
    }

    # 2. Carpeta de contexto ~/repositorios/<ctx>. El ctx puede ser el nombre del
    #    perfil o resolverse por el email de ~/.gitconfig-<ctx>.
    $reposRoot = Join-Path $HOME 'repositorios'
    if ($Dir -and $Dir.StartsWith($reposRoot, [StringComparison]::OrdinalIgnoreCase)) {
        $rest = $Dir.Substring($reposRoot.Length).TrimStart('\', '/')
        $ctx  = ($rest -split '[\\/]')[0]
        if ($ctx) {
            $found = $null
            if ($script:GitIdentities.ContainsKey($ctx)) {
                $found = $ctx
            } else {
                $ctxFile = Join-Path $HOME ".gitconfig-$ctx"
                if (Test-Path -LiteralPath $ctxFile) {
                    $ctxMail = (git config --file $ctxFile user.email 2>$null)
                    if ($ctxMail) {
                        # Orden estable: dos perfiles pueden compartir email.
                        foreach ($p in ($script:GitIdentities.Keys | Sort-Object)) {
                            if ($script:GitIdentities[$p].email -eq $ctxMail) { $found = $p; break }
                        }
                    }
                }
            }
            if ($found) { return @{ profile = $found; source = "carpeta de contexto ($ctx)" } }
        }
    }

    return $null
}

<#
.SYNOPSIS Clonar repo y configurar identidad local automáticamente
.DESCRIPTION El perfil es opcional: si no se pasa, se deduce del host-alias del
remoto o de la carpeta de contexto (~/repositorios/<ctx>). Un targetDir que ya
existe se toma como carpeta padre y el repo se clona en <targetDir>/<repo>.
.EXAMPLE gclone <url> [dir] [-p perfil]
.EXAMPLE gclone -remoteUrl git@gitlab.com-xxx:grupo/repo.git -perfil work
#>
function gclone {
    [CmdletBinding(SupportsShouldProcess=$true)]
    param(
        [Parameter(Mandatory=$true, Position=0)]
        [string]$remoteUrl,
        [Parameter(Position=1)]
        [string]$targetDir = "",
        [string]$perfil = ""
    )

    if ($remoteUrl -notmatch '^(?:git@[\w.-]+:.+(?:\.git)?|ssh://git@[\w.-]+/.+(?:\.git)?|https://[\w.-]+/.+(?:\.git)?)$') {
        throw "URL inválida: $remoteUrl"
    }

    $originHost = Get-GitUrlHost $remoteUrl
    $repoName   = [IO.Path]::GetFileNameWithoutExtension(($remoteUrl -replace '^[^:]+:|^https?://[^/]+/',''))

    # PowerShell no expande '~' ni relativos dentro de un [string]: se normalizan a mano.
    if ($targetDir) {
        $targetDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($targetDir)
    }

    # Un targetDir EXISTENTE es el padre: se clona dentro como <dir>/<repo>.
    $cloneDir = if ([string]::IsNullOrWhiteSpace($targetDir)) {
        Join-Path (Get-Location) $repoName
    } elseif (Test-Path -LiteralPath $targetDir -PathType Container) {
        Join-Path $targetDir $repoName
    } else {
        $targetDir
    }

    if (-not $perfil) {
        $guess = Resolve-GitProfileGuess -Url $remoteUrl -Dir $cloneDir
        if (-not $guess) {
            throw "No pude inferir el perfil; pasalo con -perfil <perfil>. Validos: $($script:GitIdentities.Keys -join ', ')"
        }
        $perfil = $guess.profile
        Write-Host "Perfil inferido: $perfil (por $($guess.source))" -ForegroundColor DarkGray
    }

    # Avisar si el remoto SSH no usa un host-alias del vault: engancha la clave
    # por defecto en vez de la del perfil y el clone puede fallar.
    if ($originHost -and $remoteUrl -notmatch '://' -and
        $script:GitSshAliases.Count -gt 0 -and -not $script:GitSshAliases.ContainsKey($originHost)) {
        Write-Host "Aviso: '$originHost' no es un host-alias del vault; conviene usar el alias SSH del perfil." -ForegroundColor DarkYellow
    }

    if (Test-Path -LiteralPath $cloneDir) {
        if ((Get-ChildItem -LiteralPath $cloneDir -Force -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0) {
            throw "El destino ya existe y no está vacío: $cloneDir"
        }
    } else {
        New-Item -ItemType Directory -Path $cloneDir -Force | Out-Null
    }

    $identity = Resolve-GitIdentity $perfil

    if ($PSCmdlet.ShouldProcess($cloneDir, "git clone $remoteUrl")) {
        git clone $remoteUrl $cloneDir | Out-Null
    }

    Push-Location $cloneDir
    try {
        git config --local user.useConfigOnly true
        git config --local user.name          $identity.name
        git config --local user.email         $identity.email
        git config --local core.autocrlf      input
        git config --local pull.rebase        true
        git config --local rebase.autostash   true
        git remote -v | Out-Null

        [pscustomobject]@{
            Repository = $repoName
            Host       = $originHost
            Path       = $cloneDir
            Profile    = $perfil
            UserName   = (git config --local user.name)
            UserEmail  = (git config --local user.email)
            Remote     = (git remote get-url origin 2>$null)
        }
    } finally {
        Pop-Location
    }
}

# $GitProfiles ahora se resuelve desde el vault (ver $script:GitIdentities arriba).
# gset-profile/ginit usan Resolve-GitIdentity para obtener name/email/signKey/sshKey.

<#
.SYNOPSIS aplicar perfil git a repo ya existente
.EXAMPLE gset-profile <perfil>
#>
function gset-profile {
    [CmdletBinding(SupportsShouldProcess)]
    param(
        [Parameter(Mandatory)][string]$Perfil,
        [string]$Path = (Get-Location),
        [switch]$Sign,
        [switch]$SetSsh
    )

    $p = Resolve-Path -LiteralPath $Path
    if ($PSCmdlet.ShouldProcess($p, "Aplicar perfil $Perfil")) {
        Push-Location $p
        try {
            git rev-parse --is-inside-work-tree 2>$null | Out-Null
            if ($LASTEXITCODE) { throw "No es un repo Git: $p" }

            $identity = Resolve-GitIdentity $Perfil
            git config --local user.name  $identity.name
            git config --local user.email $identity.email

            if ($Sign -and $identity.signKey) {
                git config --local commit.gpgsign   true
                git config --local user.signingkey  $identity.signKey
            }
            if ($SetSsh -and $identity.sshKey) {
                git config --local core.sshCommand ("ssh -i " + $identity.sshKey)
            }

            Write-Host "Perfil '$Perfil' aplicado en $p" -ForegroundColor Green
        } finally {
            Pop-Location
        }
    }
}

<#
.SYNOPSIS git init + perfil de identidad + .gitignore y AGENTS.md base
.EXAMPLE ginit <perfil> [path]
#>
function ginit {
    [CmdletBinding(SupportsShouldProcess)]
    param(
        [Parameter(Mandatory)][string]$Perfil,
        [string]$Path = (Get-Location),
        [switch]$Sign,
        [switch]$SetSsh
    )

    $p = Resolve-Path -LiteralPath $Path
    if ($PSCmdlet.ShouldProcess($p, "git init + perfil $Perfil")) {
        Push-Location $p
        try {
            if (-not (Test-Path .git)) { git init -b main | Out-Null }
            gset-profile -Perfil $Perfil -Path $p -Sign:$Sign -SetSsh:$SetSsh
            git config --local --unset-all pull.rebase         2>$null
            git config --local --unset-all init.defaultbranch  2>$null
            git config --local --unset-all core.autocrlf       2>$null
            git config --local --unset-all core.editor         2>$null
            # .gitignore base desde la plantilla versionada (paridad con
            # bash/zsh). Solo si el repo aun no tiene uno (nunca pisarlo).
            $tpl = Join-Path $HOME '.dotfiles\git\gitignore-proyecto'
            if (-not (Test-Path (Join-Path $p '.gitignore')) -and (Test-Path $tpl)) {
                Copy-Item -LiteralPath $tpl -Destination (Join-Path $p '.gitignore')
                Write-Host ".gitignore base creado (plantilla de dotfiles — suma lo de tu stack)" -ForegroundColor DarkGray
            }
            # AGENTS.md base si falta.
            $agentsTpl = Join-Path $HOME '.dotfiles\git\agents-proyecto.md'
            if (-not (Test-Path (Join-Path $p 'AGENTS.md')) -and (Test-Path $agentsTpl)) {
                Copy-Item -LiteralPath $agentsTpl -Destination (Join-Path $p 'AGENTS.md')
                Write-Host "AGENTS.md base creado (plantilla de dotfiles — completalo con el agente)" -ForegroundColor DarkGray
            }
            # REVIEW.md base si falta: criterios de /code-review y del agente reviewer.
            $reviewTpl = Join-Path $HOME '.dotfiles\git\review-proyecto.md'
            if (-not (Test-Path (Join-Path $p 'REVIEW.md')) -and (Test-Path $reviewTpl)) {
                Copy-Item -LiteralPath $reviewTpl -Destination (Join-Path $p 'REVIEW.md')
                Write-Host "REVIEW.md base creado (plantilla de dotfiles — completá lo propio del proyecto)" -ForegroundColor DarkGray
            }
            # CLAUDE.md de una línea si falta: la revisión de código lee CLAUDE.md, no AGENTS.md.
            $claudeMd = Join-Path $p 'CLAUDE.md'
            if (-not (Test-Path $claudeMd) -and (Test-Path (Join-Path $p 'AGENTS.md'))) {
                Set-Content -LiteralPath $claudeMd -Value '@AGENTS.md' -Encoding utf8NoBOM
                Write-Host "CLAUDE.md creado (importa AGENTS.md para Claude Code y la revisión de código)" -ForegroundColor DarkGray
            }
            # Sensor de secretos (pre-commit con gitleaks) si el repo no trae hooks propios.
            $hook = Join-Path $HOME '.dotfiles\git\hooks\pre-commit'
            if ((Test-Path $hook) -and -not (git config --local --get core.hooksPath)) {
                git config --local core.hooksPath '~/.dotfiles/git/hooks'
                Write-Host "Sensor de secretos activado (pre-commit de dotfiles)" -ForegroundColor DarkGray
            }
        } finally {
            Pop-Location
        }
    }
}

<#
.SYNOPSIS agregar/actualizar remoto con alias SSH
.EXAMPLE gremote <alias-ssh> <ns/repo> [nombre]
#>
function gremote {
    [CmdletBinding(SupportsShouldProcess)]
    param(
        [Parameter(Mandatory)][string]$Alias,
        [Parameter(Mandatory)][string]$PathNs,
        [string]$Name = 'origin'
    )

    $ssh = "git@${Alias}:$PathNs.git"
    if ($PSCmdlet.ShouldProcess((Get-Location), "git remote add/set $Name $ssh")) {
        if (git remote get-url $Name 2>$null) {
            git remote set-url $Name $ssh | Out-Null
        } else {
            git remote add $Name $ssh | Out-Null
        }
        Write-Host "Remote '$Name' → $ssh" -ForegroundColor Cyan
    }
}

# ==============================================================================
# SSH KEYS — dar de alta y sincronizar claves del vault (paridad bash/zsh)
# ------------------------------------------------------------------------------
# El vault versiona las claves SSH cifradas con age, su .pub y el ssh/config.
# ssh-newkey da de alta una clave; vault-sync trae los cambios a esta maquina.
# ==============================================================================

$script:VAULT_DIR = if ($env:VAULT_DIR) { $env:VAULT_DIR } else { Join-Path $HOME '.dotfiles-vault' }

# ssh-newkey <nombre> — genera una clave nueva y la deja lista en el vault.
# Deja el 'git add' hecho; el commit/push lo hace el usuario (regla del repo).
<#
.SYNOPSIS genera un par de claves SSH nuevo (cifra con age)
.EXAMPLE ssh-newkey <nombre>
#>
function ssh-newkey {
    param([Parameter(Mandatory)][string]$Name)

    if (-not (Get-Command age -EA SilentlyContinue))        { Write-Host "Falta 'age' (winget install FiloSottile.age)" -ForegroundColor Red; return }
    if (-not (Get-Command ssh-keygen -EA SilentlyContinue)) { Write-Host "Falta 'ssh-keygen' (OpenSSH)" -ForegroundColor Red; return }
    $keysDir = Join-Path $script:VAULT_DIR 'ssh\keys'
    if (-not (Test-Path $keysDir)) { Write-Host "No existe $keysDir (falta el vault?)" -ForegroundColor Red; return }

    $key     = Join-Path $HOME ".ssh\$Name"
    $ageFile = Join-Path $keysDir "$Name.age"
    if ((Test-Path $key) -or (Test-Path $ageFile)) {
        Write-Host "Ya existe una clave '$Name' (en ~/.ssh o en el vault). Elegi otro nombre." -ForegroundColor Red; return
    }
    if (-not (Test-Path (Join-Path $HOME '.ssh'))) { New-Item -ItemType Directory -Path (Join-Path $HOME '.ssh') | Out-Null }

    # 1) Generar el par (sin passphrase: la protege age en el vault)
    ssh-keygen -t ed25519 -f $key -N '""' -C "$Name-$env:COMPUTERNAME"
    if ($LASTEXITCODE -ne 0) { Write-Host "Fallo ssh-keygen" -ForegroundColor Red; return }

    # 2) Encriptar la privada con age (pide passphrase interactiva — la tipeas vos)
    Write-Host "Encriptando la clave con age (usa la MISMA passphrase que las otras del vault):"
    age -p -o $ageFile $key
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Fallo el encriptado con age. Limpiando." -ForegroundColor Red
        Remove-Item -Force -EA SilentlyContinue $key, "$key.pub", $ageFile; return
    }
    # 3) Copiar la publica al vault
    Copy-Item "$key.pub" (Join-Path $keysDir "$Name.pub") -Force

    # 4) Datos del Host para el ssh/config (opcional)
    $host_ = Read-Host "Alias/Host para ssh/config [$Name] (vacio = no agregar)"
    if ($host_) {
        $hostname = Read-Host "HostName (IP o dominio)"
        $user     = Read-Host "Usuario remoto"
        $port     = Read-Host "Puerto [22]"
        $cfg = Join-Path $script:VAULT_DIR 'ssh\config'
        $block = "`n# $Name`nHost $host_`n    HostName $(if($hostname){$hostname}else{'CAMBIAME'})`n    User $(if($user){$user}else{'CAMBIAME'})`n"
        if ($port -and $port -ne '22') { $block += "    Port $port`n" }
        $block += "    IdentityFile ~/.ssh/$Name`n    IdentitiesOnly yes`n"
        Add-Content -Path $cfg -Value $block
        Copy-Item $cfg (Join-Path $HOME '.ssh\config') -Force
        Write-Host "Host '$host_' agregado a ssh/config (vault y ~/.ssh)."
    }

    # 5) Dejar el git add listo (commit/push manual)
    git -C $script:VAULT_DIR add "ssh/keys/$Name.age" "ssh/keys/$Name.pub" ssh/config 2>$null
    Write-Host ""
    Write-Host "Clave '$Name' lista. Publica (dasela al server / ssh-copy-id):"
    Write-Host "  $(Get-Content "$key.pub")"
    Write-Host ""
    Write-Host "Falta commitear/pushear el vault:"
    Write-Host "  git -C `"$script:VAULT_DIR`" commit -m `"feat(ssh): agrego clave $Name`" ; git -C `"$script:VAULT_DIR`" push"
}

# vault-sync — pull del vault, aplica ssh/config, desencripta las .age que falten y
# restaura ~/.env si falta.
<#
.SYNOPSIS sincroniza (pull+push) el repo privado del vault
.EXAMPLE vault-sync
#>
function vault-sync {
    if (-not (Test-Path (Join-Path $script:VAULT_DIR '.git'))) { Write-Host "No hay repo git en $script:VAULT_DIR (falta el vault?)" -ForegroundColor Red; return }

    # 1) Pull del remoto
    Write-Host "Actualizando el vault ($script:VAULT_DIR)..."
    git -C $script:VAULT_DIR pull --rebase --autostash
    if ($LASTEXITCODE -ne 0) { Write-Host "Fallo el git pull del vault." -ForegroundColor Red; return }

    $sshDir = Join-Path $HOME '.ssh'
    if (-not (Test-Path $sshDir)) { New-Item -ItemType Directory -Path $sshDir | Out-Null }

    # 2) Aplicar ssh/config (copia, no symlink — igual que el bootstrap)
    $cfg = Join-Path $script:VAULT_DIR 'ssh\config'
    if (Test-Path $cfg) { Copy-Item $cfg (Join-Path $sshDir 'config') -Force; Write-Host "ssh/config aplicado." }

    # 3) Desencriptar las .age que falten
    if (-not (Get-Command age -EA SilentlyContinue)) { Write-Host "Falta 'age' — no puedo desencriptar (winget install FiloSottile.age)" -ForegroundColor Red; return }
    $keysDir = Join-Path $script:VAULT_DIR 'ssh\keys'
    $ageFiles = Get-ChildItem -Path $keysDir -Filter '*.age' -File -EA SilentlyContinue
    $missing = @($ageFiles | Where-Object { -not (Test-Path (Join-Path $sshDir $_.BaseName)) })

    if ($missing.Count -eq 0) {
        Write-Host "Todas las claves ya estan en ~/.ssh, nada que desencriptar."
    } else {
        # age lee la passphrase de la consola, no de stdin: pregunta por cada clave.
        Write-Host "age pedira la passphrase por cada clave nueva ($($missing.Count)):"
        foreach ($f in $missing) {
            $dst = Join-Path $sshDir $f.BaseName
            Write-Host "  $($f.BaseName):"
            age -d -o $dst $f.FullName
            if ($LASTEXITCODE -eq 0) { Write-Host "  desencriptada: $($f.BaseName)" }
            else { Remove-Item -Force -EA SilentlyContinue $dst; Write-Host "  ERROR con $($f.BaseName) (passphrase incorrecta?)" -ForegroundColor Red }
        }
    }

    # 4) Copiar las publicas que falten
    Get-ChildItem -Path $keysDir -Filter '*.pub' -File -EA SilentlyContinue | ForEach-Object {
        $dst = Join-Path $sshDir $_.Name
        if (-not (Test-Path $dst)) { Copy-Item $_.FullName $dst -Force }
    }
    # 5) Restaurar ~/.env desde el vault si falta (nunca pisa uno existente:
    #    el local puede tener tokens mas nuevos; para subirlo: env-save)
    $envAge = Join-Path $script:VAULT_DIR 'env\env.age'
    $envDst = Join-Path $HOME '.env'
    if (Test-Path $envAge) {
        if (Test-Path $envDst) {
            Write-Host "~/.env ya existe (no se pisa). Para subir cambios al vault: env-save; para traer los del vault: env-load"
        } else {
            Write-Host "Restaurando ~/.env desde el vault:"
            age -d -o $envDst $envAge
            if ($LASTEXITCODE -eq 0) { Protect-DotEnv $envDst; Write-Host "  ~/.env restaurado." }
            else { Remove-Item -Force -EA SilentlyContinue $envDst; Write-Host "  ERROR restaurando ~/.env (passphrase incorrecta?)" -ForegroundColor Red }
        }
    }
    Write-Host "vault-sync completo."
}

# env-save — cifra ~/.env con age y lo guarda en el vault. Correrlo al agregar o rotar
# un token. Deja el 'git add' hecho; commit y push manuales.
<#
.SYNOPSIS cifra ~/.env con age y lo guarda en el vault
.EXAMPLE env-save
#>
function env-save {
    $envSrc = Join-Path $HOME '.env'
    if (-not (Test-Path $envSrc)) { Write-Host "No existe ~/.env, nada que guardar." -ForegroundColor Red; return }
    if (-not (Get-Command age -EA SilentlyContinue)) { Write-Host "Falta 'age' (winget install FiloSottile.age)" -ForegroundColor Red; return }
    if (-not (Test-Path (Join-Path $script:VAULT_DIR '.git'))) { Write-Host "No hay repo git en $script:VAULT_DIR (falta el vault?)" -ForegroundColor Red; return }

    $envDir = Join-Path $script:VAULT_DIR 'env'
    if (-not (Test-Path $envDir)) { New-Item -ItemType Directory -Path $envDir | Out-Null }
    $dst = Join-Path $envDir 'env.age'
    $tmp = "$dst.tmp"
    # Cifrar a un temporal: si age falla (passphrase sin confirmar, Ctrl+C) el
    # env.age anterior del vault queda intacto.
    Write-Host "Cifrando ~/.env con age (usa la MISMA passphrase que las claves del vault):"
    age -p -o $tmp $envSrc
    if ($LASTEXITCODE -ne 0) {
        Remove-Item -Force -EA SilentlyContinue $tmp
        Write-Host "Fallo el cifrado con age; el vault quedo como estaba." -ForegroundColor Red; return
    }
    Move-Item -Force $tmp $dst
    git -C $script:VAULT_DIR add env/env.age 2>$null
    Write-Host "~/.env guardado cifrado en el vault (env/env.age)."
    Write-Host "Falta commitear/pushear el vault:"
    Write-Host "  git -C `"$script:VAULT_DIR`" commit -m `"chore(env): actualizo env`" ; git -C `"$script:VAULT_DIR`" push"
}

# env-load — trae a esta PC el ~/.env que otra guardo con env-save (vault-sync no
# pisa uno existente). Antes de reemplazar muestra que nombres cambian, nunca los valores.
<#
.SYNOPSIS pull del vault y reemplaza ~/.env con env/env.age
.EXAMPLE env-load
#>
function env-load {
    if (-not (Get-Command age -EA SilentlyContinue)) { Write-Host "Falta 'age' (winget install FiloSottile.age)" -ForegroundColor Red; return }
    if (-not (Test-Path (Join-Path $script:VAULT_DIR '.git'))) { Write-Host "No hay repo git en $script:VAULT_DIR (falta el vault?)" -ForegroundColor Red; return }
    git -C $script:VAULT_DIR pull --rebase --autostash
    if ($LASTEXITCODE -ne 0) { Write-Host "Fallo el git pull del vault; ~/.env quedo como estaba." -ForegroundColor Red; return }
    $src = Join-Path $script:VAULT_DIR 'env\env.age'
    if (-not (Test-Path $src)) { Write-Host "El vault no tiene env/env.age (correr env-save en la otra PC)." -ForegroundColor Red; return }
    $dst = Join-Path $HOME '.env'
    $tmp = "$dst.vault.tmp"
    # finally borra el temporal descifrado en cualquier salida, también con Ctrl+C.
    try {
        age -d -o $tmp $src
        if ($LASTEXITCODE -ne 0) { Write-Host "Fallo el descifrado (passphrase incorrecta?); ~/.env quedo como estaba." -ForegroundColor Red; return }
        Protect-DotEnv $tmp
        if (Test-Path $dst) {
            # Las lineas dentro de un valor entre comillas de varias lineas (una
            # clave PEM) son parte del valor, no nombres: nunca se imprimen.
            $readEnv = {
                param($path)
                $vars = @{}
                $quote = $null
                foreach ($line in Get-Content $path) {
                    if ($quote) {
                        $vars[$key] += "`n$line"
                        if ($line.EndsWith($quote)) { $quote = $null }
                        continue
                    }
                    $line = $line -replace '^\s*export\s+', ''
                    $i = $line.IndexOf('=')
                    if ($i -le 0 -or $line.Substring(0, $i).TrimEnd() -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { continue }
                    $key = $line.Substring(0, $i).TrimEnd()
                    $value = $line.Substring($i + 1).TrimStart()
                    $vars[$key] = $value
                    $q = if ($value.Length -gt 0) { $value[0].ToString() } else { '' }
                    if (($q -eq '"' -or $q -eq "'") -and ($value.Length -eq 1 -or -not $value.EndsWith($q))) { $quote = $q }
                }
                $vars
            }
            $old = & $readEnv $dst
            $new = & $readEnv $tmp
            $changes = @(
                foreach ($k in $new.Keys) {
                    if (-not $old.ContainsKey($k)) { "  + $k (nuevo)" }
                    elseif ($old[$k] -cne $new[$k]) { "  ~ $k (cambia)" }
                }
                foreach ($k in $old.Keys) { if (-not $new.ContainsKey($k)) { "  - $k (se borra)" } }
            )
            if ($changes.Count -eq 0) { Write-Host "~/.env ya esta igual al del vault."; return }
            Write-Host "Cambios en ~/.env (solo nombres):"
            $changes | ForEach-Object { Write-Host $_ }
            if ((Read-Host "Reemplazar ~/.env? [s/N]") -notmatch '^[sS]') { Write-Host "Cancelado; ~/.env quedo como estaba."; return }
        }
        Move-Item -Force $tmp $dst
        Write-Host "~/.env actualizado desde el vault (conenv ya usa los valores nuevos)."
    } finally {
        Remove-Item -Force -EA SilentlyContinue $tmp
    }
}

<#
.SYNOPSIS (interna) deja ~/.env legible solo por tu usuario (equivale a chmod 600)
.EXAMPLE Protect-DotEnv <archivo>
#>
function Protect-DotEnv {
    param([string]$Path)
    $acl = Get-Acl $Path
    $acl.SetAccessRuleProtection($true, $false)
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($env:USERNAME, 'FullControl', 'None', 'None', 'Allow')
    $acl.SetAccessRule($rule)
    Set-Acl $Path $acl
}

# ==============================================================================
# GBROWSER + .ENV LOADER
# ==============================================================================

<#
.SYNOPSIS (interna) carga variables desde un archivo .env
.EXAMPLE Load-DotEnv [archivo]
#>
function Load-DotEnv {
    param([string]$Path = (Join-Path $HOME ".env"))
    if (-not (Test-Path $Path)) { return @{} }
    $map = @{}
    Get-Content -Raw -Path $Path -EA SilentlyContinue -Encoding UTF8 |
        ForEach-Object {
            $_ -split "`n" | ForEach-Object {
                $line = $_.Trim()
                if ($line -eq '' -or $line.StartsWith('#')) { return }
                $line = $line -replace '^export\s+', ''   # tolerar 'export K=V'
                $kv = $line -split '=', 2
                if ($kv.Count -eq 2) {
                    $k = $kv[0].Trim()
                    $v = $kv[1].Trim().Trim('"').Trim("'")
                    # Clave invalida (espacios, etc.): saltear (paridad con bash/zsh)
                    if ($k -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { return }
                    $map[$k] = $v
                }
            }
        }
    return $map
}
<#
.SYNOPSIS (interna) obtiene un secreto del .env o del entorno
.EXAMPLE Get-SecretFromEnv <nombre>
#>
function Get-SecretFromEnv {
    param([string]$Name)
    # Se lee el archivo en cada llamada: el contenido no queda en la sesión.
    $dotenv = Load-DotEnv
    if ($dotenv.ContainsKey($Name)) { return $dotenv[$Name] }
    $t = [Environment]::GetEnvironmentVariable($Name, 'Process')
    if ([string]::IsNullOrWhiteSpace($t)) { $t = [Environment]::GetEnvironmentVariable($Name, 'User') }
    if ([string]::IsNullOrWhiteSpace($t)) { $t = [Environment]::GetEnvironmentVariable($Name, 'Machine') }
    return $t
}

# Los tokens no se exportan al arrancar: cualquier proceso (un agente con `env`)
# los vería. Cada comando que necesita uno lo pide con conenv.

<#
.SYNOPSIS corre un bloque con solo esas variables de ~/.env
.EXAMPLE conenv GITLAB_TOKEN_MIUSUARIO { glab repo list }
#>
function conenv {
    param(
        [Parameter(Mandatory)][string[]]$Names,
        [Parameter(Mandatory)][scriptblock]$Command
    )
    $dotenv = Load-DotEnv
    foreach ($name in $Names) {
        if (-not $dotenv.ContainsKey($name)) { throw "conenv: $name no está en ~/.env" }
    }
    $previous = @{}
    foreach ($name in $Names) {
        $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        Set-Item -Path "env:$name" -Value $dotenv[$name]
    }
    # Al terminar, la terminal vuelve a como estaba.
    try { & $Command }
    finally {
        foreach ($name in $Names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
    }
}

<#
.SYNOPSIS consultar repos de un namespace en GitLab o GitHub
.EXAMPLE gbrowser gitlab.com-<mi-alias>:grupo/subgrupo
.EXAMPLE gbrowser github.com-<mi-alias>:owner -Recurse -Json
#>
function gbrowser {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory=$true)][string]$RemotePath,
        [switch]$Recurse,
        [switch]$Json,
        [string]$Token
    )

    if ($RemotePath -notmatch '^(?<alias>[^:]+):(?<ns>.+)$') {
        throw "Formato inválido. Ej: <alias-ssh>:grupo/subgrupo"
    }

    $alias = $Matches.alias
    $ns    = ($Matches.ns).Trim('/')
    if ($alias -like 'git@*') { $alias = $alias -replace '^git@','' }

    # Mapa de aliases cargado desde el vault ($script:GitHostAliases)
    $CFG = $script:GitHostAliases
    if ($CFG.Count -eq 0) {
        throw "Host-aliases no cargados (falta el vault: git-identities.ps1)."
    }
    if (-not $CFG.ContainsKey($alias)) {
        throw "Alias desconocido: $alias. Agregalo en GitHostAliases en el vault."
    }

    $plat   = $CFG[$alias].platform
    $base   = $CFG[$alias].base
    $tokEnv = $CFG[$alias].tokenEnv
    $token  = if ($Token) { $Token } else { Get-SecretFromEnv $tokEnv }

    if ($plat -eq 'gitlab' -and [string]::IsNullOrWhiteSpace($token)) {
        throw "Falta token ($tokEnv) para alias '$alias'."
    }

    $results = [System.Collections.Generic.List[object]]::new()

    if ($plat -eq 'gitlab') {
        $api = "$base/api/v4"
        $H   = @{ 'PRIVATE-TOKEN' = $token }

        function _gl-get($u) {
            try { ,(Invoke-RestMethod -Headers $H -Uri $u -Method GET -EA Stop) }
            catch { throw "GitLab API error: $($_.Exception.Message) ($u)" }
        }

        $isGroup = $false; $groupId = $null; $userId = $null

        try {
            $groupId = (_gl-get "$api/groups/$([uri]::EscapeDataString($ns))").id
            $isGroup = $true
        } catch {
            $u = _gl-get "$api/users?username=$([uri]::EscapeDataString($ns))"
            if ($u -and $u.Count -ge 1) { $userId = $u[0].id }
            else { throw "No se encontró grupo ni usuario '$ns' en $base" }
        }

        function _gl-addProject($p, [string]$alias, [string]$base, [System.Collections.Generic.List[object]]$results) {
            $results.Add([pscustomobject]@{
                Platform = 'GitLab'
                Name     = $p.name
                Path     = $p.path_with_namespace
                SSH      = "git@${alias}:$($p.path_with_namespace).git"
                HTTPS    = "$($base.TrimEnd('/'))/$($p.path_with_namespace).git"
                Web      = $p.web_url
            })
        }

        if ($isGroup) {
            function _gl-listProjects([int]$g, [string]$alias, [string]$api, [string]$base, [System.Collections.Generic.List[object]]$results) {
                $page = 1
                while ($true) {
                    $b = _gl-get "$api/groups/$g/projects?per_page=100&page=$page&order_by=path&simple=true"
                    if (-not $b -or $b.Count -eq 0) { break }
                    foreach ($p in $b) { _gl-addProject $p $alias $base $results }
                    $page++
                }
            }
            function _gl-listSubgroups([int]$g, [string]$alias, [string]$api, [string]$base, [System.Collections.Generic.List[object]]$results, [switch]$Recurse) {
                $page = 1
                while ($true) {
                    $b = _gl-get "$api/groups/$g/subgroups?per_page=100&page=$page&order_by=path"
                    if (-not $b -or $b.Count -eq 0) { break }
                    foreach ($sg in $b) {
                        _gl-listProjects $sg.id $alias $api $base $results
                        if ($Recurse) { _gl-listSubgroups $sg.id $alias $api $base $results -Recurse:$Recurse }
                    }
                    $page++
                }
            }
            _gl-listProjects  $groupId $alias $api $base $results
            _gl-listSubgroups $groupId $alias $api $base $results -Recurse:$Recurse
        } else {
            $page = 1
            while ($true) {
                $b = _gl-get "$api/users/$userId/projects?per_page=100&page=$page&order_by=path&simple=true"
                if (-not $b -or $b.Count -eq 0) { break }
                foreach ($p in $b) { _gl-addProject $p $alias $base $results }
                $page++
            }
        }

    } else {
        $api = $base
        $H   = @{ 'User-Agent'='gbrowser'; 'X-GitHub-Api-Version'='2022-11-28' }
        if (-not [string]::IsNullOrWhiteSpace($token)) { $H['Authorization'] = "Bearer $token" }

        function _gh-get($u) {
            try { ,(Invoke-RestMethod -Headers $H -Uri $u -Method GET -EA Stop) }
            catch { throw "GitHub API error: $($_.Exception.Message) ($u)" }
        }

        $owner, $prefix = if ($ns -match '^[^/]+/') { $ns.Split('/', 2) } else { @($ns, $null) }

        $page = 1
        while ($true) {
            try { $b = _gh-get "$api/orgs/$owner/repos?per_page=100&page=$page&sort=full_name&direction=asc&type=public" }
            catch { $b = $null }
            if (-not $b -or $b.Count -eq 0) { break }
            foreach ($r in $b) {
                if ($prefix -and ($r.name -notlike "$prefix*")) { continue }
                $path = "$owner/$($r.name)"
                $results.Add([pscustomobject]@{
                    Platform='GitHub'; Name=$r.name; Path=$path
                    SSH="git@${alias}:$path.git"; HTTPS="https://github.com/$path.git"; Web=$r.html_url
                })
            }
            $page++
        }

        if ($results.Count -eq 0) {
            $page = 1
            while ($true) {
                $b = _gh-get "$api/users/$owner/repos?per_page=100&page=$page&sort=full_name&direction=asc&type=owner"
                if (-not $b -or $b.Count -eq 0) { break }
                foreach ($r in $b) {
                    if ($prefix -and ($r.name -notlike "$prefix*")) { continue }
                    $path = "$owner/$($r.name)"
                    $results.Add([pscustomobject]@{
                        Platform='GitHub'; Name=$r.name; Path=$path
                        SSH="git@${alias}:$path.git"; HTTPS="https://github.com/$path.git"; Web=$r.html_url
                    })
                }
                $page++
            }
        }
    }

    $out = $results | Sort-Object Path
    if ($Json) {
        @{ alias=$alias; namespace=$ns; count=$out.Count; items=$out } | ConvertTo-Json -Depth 5
    } else {
        $out | Format-Table -AutoSize Platform,Name,Path,SSH
        Write-Host ("Total de repositorios en {0}:{1} → {2}" -f $alias, $ns, $out.Count) -ForegroundColor DarkCyan
    }
}

# ==============================================================================
# AWS / CLAUDE CODE SMG
# ==============================================================================

<#
.SYNOPSIS lanzar opencode con la cuenta Bedrock del trabajo
.EXAMPLE opencode-smg
#>
function opencode-smg {
    # Modelos, perfil y region salen de la config local del trabajo (fuera del repo: datos de la empresa).
    $cfg = Join-Path $HOME '.config\opencode-smg\opencode.json'
    if (-not (Test-Path $cfg)) { Write-Error "Falta $cfg (docs/harness-portable.md)."; return }
    $bedrock = (Get-Content $cfg -Raw | ConvertFrom-Json).providers.'amazon-bedrock'.settings
    $awsProfile = $bedrock.profile
    if ($awsProfile) {
        aws sts get-caller-identity --profile $awsProfile *> $null
        if ($LASTEXITCODE -ne 0) {
            Write-Host "Sesion SSO caducada o ausente, ejecutando: aws sso login --profile $awsProfile" -ForegroundColor Yellow
            aws sso login --profile $awsProfile
            if ($LASTEXITCODE -ne 0) { Write-Error 'Fallo el login SSO, abortando.'; return }
        }
    }
    # Un `claude` que se lance adentro (docs/sesiones.md) usa la cuenta del trabajo, no la personal.
    $vars = @{
        OPENCODE_CONFIG = $cfg
        CLAUDE_CODE_USE_BEDROCK = '1'
        AWS_REGION = if ($bedrock.region) { $bedrock.region } else { 'us-east-1' }
        ANTHROPIC_MODEL = 'us.anthropic.claude-haiku-5-5'
        ANTHROPIC_DEFAULT_HAIKU_MODEL = 'us.anthropic.claude-haiku-5-5'
    }
    if ($awsProfile) { $vars.AWS_PROFILE = $awsProfile }
    $prev = @{}
    foreach ($n in $vars.Keys) {
        $prev[$n] = [Environment]::GetEnvironmentVariable($n, 'Process')
        [Environment]::SetEnvironmentVariable($n, $vars[$n], 'Process')
    }
    # Servidor propio: el de fondo es compartido y se queda con la cuenta de quien lo arranco.
    try { opencode --standalone @args }
    finally { foreach ($n in $prev.Keys) { [Environment]::SetEnvironmentVariable($n, $prev[$n], 'Process') } }
}

<#
.SYNOPSIS lanzar Claude Code con perfil Bedrock de SMG
.EXAMPLE claude-smg
#>
function claude-smg {
    # Se guardan los valores previos para restaurarlos al salir.
    $prev = @{}
    foreach ($n in 'CLAUDE_CODE_USE_BEDROCK','AWS_PROFILE','AWS_REGION','ANTHROPIC_MODEL','ANTHROPIC_SMALL_FAST_MODEL',
                   'ANTHROPIC_DEFAULT_SONNET_MODEL','ANTHROPIC_DEFAULT_HAIKU_MODEL','ANTHROPIC_DEFAULT_OPUS_MODEL',
                   'SECURITY_REVIEW_MODEL','SG_AGENTIC_MODEL') {
        $prev[$n] = [Environment]::GetEnvironmentVariable($n, 'Process')
    }

    # La config sale de ~/.env a pedido; el perfil es AWS_SSO_PROFILE, el que escribe el bootstrap.
    $smgCfg = @{}
    foreach ($n in 'AWS_SSO_PROFILE','CLAUDE_SMG_AWS_PROFILE','CLAUDE_SMG_AWS_REGION','CLAUDE_SMG_MODELS','CLAUDE_SMG_MODEL','CLAUDE_SMG_SMALL_MODEL') {
        $smgCfg[$n] = Get-SecretFromEnv $n
    }
    $env:CLAUDE_CODE_USE_BEDROCK = "1"
    $env:AWS_PROFILE             = if ($smgCfg.AWS_SSO_PROFILE) { $smgCfg.AWS_SSO_PROFILE } elseif ($smgCfg.CLAUDE_SMG_AWS_PROFILE) { $smgCfg.CLAUDE_SMG_AWS_PROFILE } else { 'default' }
    $env:AWS_REGION              = if ($smgCfg.CLAUDE_SMG_AWS_REGION)  { $smgCfg.CLAUDE_SMG_AWS_REGION }  else { 'us-east-1' }
    # La cuenta solo habilita esos modelos en Bedrock: el picker se restringe con
    # availableModels y el primero es el default. Se pisan con CLAUDE_SMG_MODELS.
    $smgList = if ($smgCfg.CLAUDE_SMG_MODELS) { $smgCfg.CLAUDE_SMG_MODELS }
               elseif ($smgCfg.CLAUDE_SMG_MODEL) { $smgCfg.CLAUDE_SMG_MODEL }
               else { 'us.anthropic.claude-sonnet-5-5,us.anthropic.claude-haiku-5-5' }
    $smgModels = @($smgList -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $env:ANTHROPIC_MODEL = $smgModels[0]
    # El picker tiene entradas fijas por familia: cada una se apunta al modelo de la lista.
    $smgPick = { param($f) $smgModels | Where-Object { $_ -match $f } | Select-Object -First 1 }
    $smgSonnet = & $smgPick 'sonnet'; $smgOpus = & $smgPick 'opus'
    if ($smgSonnet) { $env:ANTHROPIC_DEFAULT_SONNET_MODEL = $smgSonnet }
    if ($smgOpus)   { $env:ANTHROPIC_DEFAULT_OPUS_MODEL   = $smgOpus }
    # Haiku hace ademas las tareas de fondo (antes Haiku 4.5: fallaban en silencio).
    $smgHaiku = if ($smgCfg.CLAUDE_SMG_SMALL_MODEL) { $smgCfg.CLAUDE_SMG_SMALL_MODEL }
                elseif (& $smgPick 'haiku') { & $smgPick 'haiku' }
                else { 'us.anthropic.claude-haiku-5-5' }
    $env:ANTHROPIC_DEFAULT_HAIKU_MODEL = $smgHaiku
    $env:ANTHROPIC_SMALL_FAST_MODEL    = $smgHaiku   # nombre viejo, por compat
    # security-guidance revisa con Opus, bloqueado en esta cuenta: se fija al Sonnet de la lista.
    if ($smgSonnet) { $env:SECURITY_REVIEW_MODEL = $smgSonnet; $env:SG_AGENTIC_MODEL = $smgSonnet }
    $smgSettings = @{ availableModels = $smgModels } | ConvertTo-Json -Compress

    $cleanup = {
        foreach ($n in $prev.Keys) {
            if ($null -ne $prev[$n]) { Set-Item "Env:$n" $prev[$n] }
            else { Remove-Item "Env:$n" -ErrorAction SilentlyContinue }
        }
    }.GetNewClosure()

    aws sts get-caller-identity --profile $env:AWS_PROFILE *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Sesion SSO caducada o ausente, ejecutando: aws sso login --profile $($env:AWS_PROFILE)" -ForegroundColor Yellow
        aws sso login --profile $env:AWS_PROFILE
        if ($LASTEXITCODE -ne 0) {
            Write-Error "Fallo el login SSO, abortando."
            & $cleanup
            return
        }
        # Revalidar: si el perfil esta incompleto (falta sso_account_id/sso_role_name),
        # el login funciona pero no hay credenciales y entrariamos en loop.
        aws sts get-caller-identity --profile $env:AWS_PROFILE *> $null
        if ($LASTEXITCODE -ne 0) {
            Write-Error "El login SSO funciono pero el perfil '$($env:AWS_PROFILE)' no obtiene credenciales (revisa sso_account_id / sso_role_name con: aws configure sso)."
            & $cleanup
            return
        }
    }

    claude --settings $smgSettings @args
    & $cleanup
}

# ==============================================================================
# DOTHELP — ayuda del repo: lista comandos por categoría
# ==============================================================================
# Paridad con bashrc/zshrc. La info sale del comment-based help de cada función
# (.SYNOPSIS = descripción, .EXAMPLE = plantilla de uso) y la categoría, del mapa
# $catMap de abajo. Se filtran las internas ('_' en el nombre o '(interna)' en el
# .SYNOPSIS). La categoría 'unix' son emuladores de comandos Linux que solo existen
# en Windows.
#   dothelp        menú interactivo (fzf): categoría → comando; deja el NOMBRE
#                  escrito en la línea (PSReadLine)
#   dothelp git    listado estático filtrado; sin fzf, listado estático

if (-not $global:__ProfileFile) {
    $global:__ProfileFile = if (Test-Path $PROFILE.AllUsersAllHosts) { $PROFILE.AllUsersAllHosts } else { $PROFILE }
}

# Mapa nombre → categoría. Lo que no esté acá cae en 'tools' (cajón por defecto).
# Orden de salida de las categorías: el de $catOrder más abajo.
$global:__DotHelpCatMap = @{
    # git
    gcl='git'; gs='git'; gst='git'; glo='git'; glg='git'; gcmm='git'; gco='git'
    gnew='git'; gsw='git'; gbr='git'; gbra='git'; grls='git'; grem='git'; grurl='git'
    gup='git'; gpsu='git'; gsync='git'; gcleanbranches='git'; gclone='git'
    ga='git'; gc='git'; gcm='git'; gca='git'; gcam='git'; gcb='git'; gl='git'; gpl='git'
    gp='git'; gpf='git'; gpo='git'; gb='git'; gbd='git'; gsta='git'; gstp='git'; grh='git'
    grs='git'; gfixup='git'; gundo='git'; gclean='git'; gprune='git'
    'gset-profile'='git'; ginit='git'; gremote='git'; gbrowser='git'
    # unix (emuladores de Linux, solo Windows)
    echolf='unix'; lss='unix'; la='unix'; ll='unix'; touch='unix'; export='unix'; unset='unix'
    grep='unix'; find='unix'; head='unix'; tail='unix'; tailf='unix'; which='unix'
    cat='unix'; less='unix'; cd='unix'
    # navegación / archivos
    'open-here'='nav'; open='nav'; edit='nav'; mkdirp='nav'; rmrf='nav'; y='nav'
    # sistema / procesos
    'update-all'='sistema'; port='sistema'; killport='sistema'; killdev='sistema'; 'backup-repos'='sistema'
    # ssh
    'ssh-newkey'='ssh'
    # herramientas
    'claude-smg'='tools'; 'opencode-smg'='tools'
    # dotfiles / config
    'clear-history'='dotfiles'; 'edit-history'='dotfiles'; 'vault-sync'='dotfiles'; reload='dotfiles'
}

<#
.SYNOPSIS ayuda del repo por categorías, con menú fzf (el «--help» del repo)
.EXAMPLE dothelp
.EXAMPLE dothelp git
#>
function dothelp {
    [CmdletBinding()]
    param(
        [string]$Filter = ''
    )

    $profilePath = $global:__ProfileFile
    if (-not $profilePath) {
        $profilePath = if (Test-Path $PROFILE.AllUsersAllHosts) { $PROFILE.AllUsersAllHosts } else { $PROFILE }
    }

    $catMap   = $global:__DotHelpCatMap
    $catOrder = @('git','unix','nav','sistema','ssh','tools','dotfiles')
    $catTitle = @{
        git='GIT'; unix='COMANDOS UNIX'; nav='NAVEGACIÓN / ARCHIVOS'
        sistema='SISTEMA / PROCESOS'; ssh='SSH / CLAVES'; tools='HERRAMIENTAS'
        dotfiles='DOTFILES / CONFIG'
    }

    # --- Extraer los comandos del profile (usa el comment-based help existente) ---
    $rxCbh = [regex]'(?ms)<#(.*?)#>\s*(?:\r?\n)*\s*function\s+([A-Za-z0-9_.-]+)\s*(?:\(|\{)'
    $text  = Get-Content -Raw -LiteralPath $profilePath -ErrorAction SilentlyContinue
    if (-not $text) { Write-Host "No se pudo leer el profile: $profilePath" -ForegroundColor Red; return }

    # Helpers del arranque del profile. El resto de las internas se detecta por el prefijo
    # '_' o por '(interna)' en el .SYNOPSIS.
    $skip = @('dothelp','Ensure-Module')

    $items = [System.Collections.Generic.List[object]]::new()
    foreach ($m in $rxCbh.Matches($text)) {
        $cbh  = $m.Groups[1].Value
        $name = $m.Groups[2].Value
        if ($name -in $skip -or $name -like '_*') { continue }

        $synopsis = ([regex]::Match($cbh, '(?ms)\.SYNOPSIS\s+(.+?)(?:\r?\n\s*\.\w+|$)').Groups[1].Value -replace '\s+',' ').Trim()
        if ($synopsis -like '(interna)*') { continue }
        $example  = ([regex]::Match($cbh, '(?ms)\.EXAMPLE\s+(.+?)(?:\r?\n\s*\.\w+|$)').Groups[1].Value -replace '\s+',' ').Trim()
        # La plantilla de uso: primer segmento del .EXAMPLE (sin el comentario '# ...').
        $uso = ($example -split '\s+#')[0].Trim()

        $cat = if ($catMap.ContainsKey($name)) { $catMap[$name] } else { 'tools' }

        $items.Add([pscustomobject]@{
            Cat  = $cat
            Name = $name
            Desc = if ($synopsis) { $synopsis } else { "función $name" }
            Uso  = if ($uso) { $uso } else { $name }
        })
    }

    # --- Filtro explícito (dothelp git) → listado estático, sin menú ---
    $useMenu = (-not $Filter) -and (Get-Command fzf -ErrorAction SilentlyContinue)

    if (-not $useMenu) {
        $sel = if ($Filter) {
            $rx = [regex]::new($Filter, 'IgnoreCase')
            $items | Where-Object { $rx.IsMatch($_.Name) -or $rx.IsMatch($_.Desc) -or $rx.IsMatch($_.Cat) }
        } else { $items }

        foreach ($c in $catOrder) {
            $grp = $sel | Where-Object { $_.Cat -eq $c }
            if (-not $grp) { continue }
            Write-Host ""
            Write-Host ("❯ " + $catTitle[$c]) -ForegroundColor DarkYellow
            Write-Host ""
            foreach ($it in $grp) {
                Write-Host ("  {0,-18} " -f $it.Name) -ForegroundColor White -NoNewline
                Write-Host $it.Desc
                if ($it.Uso -and $it.Uso -ne $it.Name) {
                    Write-Host ("    ↳ " + $it.Uso) -ForegroundColor DarkGray
                }
            }
        }
        Write-Host ""
        return
    }

    # --- Menú en dos pasos: categoría → comando. Sin --preview: en Windows fzf lo corre bajo cmd.exe ---
    $tab = "`t"

    # Paso 1: categorías con conteo.
    $menu1 = foreach ($c in $catOrder) {
        $n = ($items | Where-Object { $_.Cat -eq $c }).Count
        if ($n -gt 0) { "$c$tab$($catTitle[$c]) ($n)" }
    }
    while ($true) {
        $pick1 = $menu1 | fzf --delimiter=$tab --with-nth=2 `
            --prompt='categoria> ' --height=50% --border=rounded --layout=reverse `
            --header='Flechas: categoria | Enter: abre | Esc: cancela'
        if (-not $pick1) { return }                       # Esc en categorías → salir
        $cat = ($pick1 -split $tab)[0]

        # Paso 2: comandos de esa categoría. Columnas: name | desc | uso.
        $menu2 = $items | Where-Object { $_.Cat -eq $cat } | ForEach-Object {
            "{0}{1}{2}{1}{3}" -f $_.Name, $tab, $_.Desc, $_.Uso
        }
        $pick2 = $menu2 | fzf --delimiter=$tab --with-nth='1,2' `
            --prompt="$cat> " --height=70% --border=rounded --layout=reverse `
            --header='Flechas: comando | Enter: lo usa | Esc: vuelve a categorias'
        if (-not $pick2) { continue }                     # Esc en comandos → volver al paso 1

        $parts = $pick2 -split $tab
        $name  = $parts[0]
        $uso   = if ($parts[2]) { $parts[2] } else { $name }
        # Se inserta solo el nombre: la plantilla de uso no es ejecutable y la funcion
        # imprime su propio uso.
        if ($uso -ne $name) {
            Write-Host "uso: " -ForegroundColor DarkGray -NoNewline
            Write-Host $uso -ForegroundColor DarkGray
        }
        # Dejar el nombre escrito en la línea, listo para completar (como print -z en zsh).
        if (Get-Command Set-PSReadLineOption -ErrorAction SilentlyContinue) {
            [Microsoft.PowerShell.PSConsoleReadLine]::Insert("$name ")
        } else {
            Write-Host "copiá y ejecutá: " -ForegroundColor DarkGray -NoNewline
            Write-Host $name -ForegroundColor White
        }
        return
    }
}
