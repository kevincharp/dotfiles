# ==============================================================================
#   catalog.ps1 - herramientas que maneja el bootstrap (espejo de catalog.sh).
#   Lo cargan bootstrap.ps1 y uninstall.ps1.
#   Remove = la desinstala 'uninstall.ps1 -RemovePackages'. Sin Remove quedan
#   el runtime (git, pwsh, python), la terminal y las apps con datos propios.
# ==============================================================================

# Catalogo de paquetes winget.
#   Key   = identificador corto para -Tools y el selector
#   Group = core | shell | dev | cloud | fonts | extras
$WINGET_PACKAGES = @(
    @{ Id='Microsoft.WindowsTerminal';      Name='Windows Terminal';        Optional=$false; Key='windows-terminal'; Group='core'   }
    @{ Id='Microsoft.PowerShell';           Name='PowerShell 7';            Optional=$false; Key='pwsh';             Group='core'   }
    @{ Id='Git.Git';                        Name='Git for Windows';         Optional=$false; Key='git';              Group='core'   }
    @{ Id='Neovim.Neovim';                  Name='Neovim';                  Optional=$false; Key='neovim';           Group='core'; Remove=$true }
    @{ Id='BurntSushi.ripgrep.MSVC';        Name='ripgrep';                 Optional=$false; Key='ripgrep';          Group='core'; Remove=$true }
    # nvim-treesitter (rama main) lo usa para compilar los parsers.
    @{ Id='tree-sitter.tree-sitter-cli';    Name='tree-sitter CLI';         Optional=$false; Key='tree-sitter-cli';  Group='core'   }
    # Compilador C para los parsers: 'zig cc', sin instalar Visual Studio.
    @{ Id='zig.zig';                        Name='Zig (compilador C)';      Optional=$false; Key='zig';              Group='core'   }
    @{ Id='junegunn.fzf';                   Name='fzf';                     Optional=$false; Key='fzf';              Group='core'; Remove=$true }
    # Los hooks de Claude Code leen el comando con jq; sin jq bloquean de mas.
    @{ Id='jqlang.jq';                      Name='jq';                      Optional=$false; Key='jq';               Group='core'   }
    @{ Id='JanDeDobbeleer.OhMyPosh';        Name='Oh My Posh';              Optional=$false; Key='oh-my-posh';       Group='shell'; Remove=$true }
    @{ Id='ajeetdsouza.zoxide';             Name='zoxide';                  Optional=$false; Key='zoxide';           Group='shell'; Remove=$true }
    @{ Id='JesseDuffield.lazygit';          Name='LazyGit';                 Optional=$false; Key='lazygit';          Group='shell'; Remove=$true }
    @{ Id='sxyazi.yazi';                    Name='yazi (file manager TUI)'; Optional=$true ; Key='yazi';             Group='shell'; Remove=$true }
    @{ Id='OpenJS.NodeJS.LTS';              Name='Node.js LTS';             Optional=$false; Key='node';             Group='dev'; Remove=$true }
    # Override: por usuario (sin admin), con python.exe en el PATH y sin el launcher py.exe.
    @{ Id='Python.Python.3.13';             Name='Python 3.13';             Optional=$false; Key='python';           Group='dev'
       Override='/quiet InstallAllUsers=0 PrependPath=1 Include_launcher=0' }
    @{ Id='Microsoft.VisualStudioCode';     Name='Visual Studio Code';      Optional=$true ; Key='vscode';           Group='dev'    }
    @{ Id='SST.opencode';                   Name='opencode';                Optional=$true ; Key='opencode';         Group='dev'; Remove=$true }
    @{ Id='Gitleaks.Gitleaks';              Name='gitleaks (secretos)';     Optional=$true ; Key='gitleaks';         Group='dev'; Remove=$true }
    @{ Id='Amazon.AWSCLI';                  Name='AWS CLI';                 Optional=$true ; Key='aws';              Group='cloud'; Remove=$true }
    @{ Id='GitHub.cli';                     Name='GitHub CLI (gh)';         Optional=$true ; Key='gh';               Group='cloud'; Remove=$true }
    @{ Id='GLab.GLab';                      Name='GitLab CLI (glab)';       Optional=$true ; Key='glab';             Group='cloud'; Remove=$true }
    @{ Id='FiloSottile.age';                Name='age (encriptacion)';      Optional=$true ; Key='age';              Group='cloud'; Remove=$true }
    @{ Id='Flow-Launcher.Flow-Launcher';    Name='Flow Launcher';           Optional=$true ; Key='flowlauncher';     Group='extras' }
    @{ Id='Obsidian.Obsidian';              Name='Obsidian';                Optional=$true ; Key='obsidian';         Group='extras' }
    @{ Id='ONLYOFFICE.DesktopEditors';      Name='OnlyOffice Editors';      Optional=$true ; Key='onlyoffice';       Group='extras' }
    @{ Id='Logitech.OptionsPlus';           Name='Logitech Options+';       Optional=$true ; Key='logitech';         Group='extras' }
    @{ Id='Microsoft.Sysinternals.SDelete'; Name='SDelete (Sysinternals)';  Optional=$true ; Key='sdelete';          Group='extras' }
    @{ Id='Microsoft.PowerBI';              Name='Power BI Desktop';        Optional=$true ; Key='powerbi';          Group='extras' }
    @{ Id='Canonical.Ubuntu.2204';          Name='Ubuntu 22.04 (WSL)';      Optional=$true ; Key='wsl-ubuntu';       Group='extras' }
)

# Herramientas con instalacion propia (no via 'winget list'): se gatean por
# seleccion igual que los paquetes winget, pero su instalacion es custom.
#   codex    -> winget OpenAI.Codex + nota de Codex Desktop (seccion 3)
#   claude   -> instalador nativo oficial (claude.ai/install.ps1)   (seccion 3)
#   firacode -> descarga FiraCode Nerd Font y la registra (sin admin)
$EXTRA_TOOLS = @(
    @{ Key='codex';    Name='Codex CLI';            Group='dev';   Id='OpenAI.Codex'; Remove=$true }
    @{ Key='claude';   Name='Claude Code';          Group='dev'   }
    @{ Key='lazyssh';  Name='lazyssh (TUI SSH)';    Group='shell' }
    @{ Key='lazysql';  Name='lazysql (TUI DB)';     Group='shell' }
    @{ Key='firacode'; Name='FiraCode Nerd Font';   Group='fonts' }
)

# Catalogo combinado, solo para el menu y la resolucion de --tools
$TOOLS_CATALOG = $WINGET_PACKAGES + $EXTRA_TOOLS
