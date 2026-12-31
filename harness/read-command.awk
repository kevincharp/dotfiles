# Prepara las lecturas del comando que revisa check-command.sh, una por línea y en este orden: simple,
# separada + simple normalizadas, sin comillas normalizada, cruda, sin comillas y rutas. Va en un solo
# proceso porque en Windows abrir cada uno puede tardar medio segundo. Con -v raw=1 el texto es el
# evento crudo. Usa split_command() de split-command.awk y sale con 1 si no se pudo separar, 3 con un espacio Unicode y 4 con demasiados `x/../`.
{ text = text (NR > 1 ? "\n" : "") $0 }
END {
    slashed = text; plain = text
    if (raw) {
        # Una `\` sola es un escape (salto, comilla), no un separador de rutas.
        gsub(/\\\\/, "/", slashed); gsub(/\\[nrt]/, " ; ", slashed); gsub(/\\"/, "", slashed)
        gsub(/\\\\\\n/, " ", plain); gsub(/\\\\/, "", plain)
        gsub(/\\[nr]|\\u[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]/, " ; ", plain); gsub(/\\t|\\"/, " ", plain)
        gsub(/\n/, ";", plain)
        simple = unquoted = plain
        split_text = ""
    } else {
        # El texto entre comillas pasa a ser un marcador: un mensaje de commit que nombra un comando no
        # lo ejecuta, pero la posición del argumento sigue contando.
        gsub(/"[^"]*"/, MARK, plain); gsub(/\047[^\047]*\047/, MARK, plain)
        count = split(plain, lines, "\n")
        for (k = 1; k <= count; k++) {
            sub(/(^|[ \t\r\f\v])#.*$/, "", lines[k])
            simple = simple (k > 1 ? ";" : "") lines[k]
        }
        split_text = split_command(text "\n")
        if (broken) exit 1
        sub(/\n+$/, "", split_text); gsub(/\n/, ";", split_text)
        unquoted = text
        gsub(/\\\n/, "", unquoted); gsub(/\n/, ";", unquoted)
        plain = text; gsub(/\n/, " ", plain)
    }
    # Un espacio Unicode (U+0085, U+00A0, U+1680, U+2000…, U+3000) separa palabras en PowerShell y es una
    # letra más en bash: fuera de comillas se bloquea, porque cambiarlo por uno común escondería comandos.
    if (simple split_text ~ /\302[\205\240]|\341\232\200|\342\200[\200-\212\250\251\257]|\342\201\237|\343\200\200/) exit 3
    # `C:\Git\git.exe` es git: sin esto, al sacar las barras quedaría `Gitgit.exe`.
    while (match(unquoted, /\\([Gg][Ii][Tt]|[Gg][Hh]|[Gg][Ll][Aa][Bb])[.][Ee][Xx][Ee]/))
        unquoted = substr(unquoted, 1, RSTART - 1) "/" substr(unquoted, RSTART + 1)
    # Sin comillas ni barras invertidas: `~/'.env'` y `-X "PUT"` se leen igual que sin ellas.
    gsub(/["\047\\]/, "", unquoted)
    # Windows separa las rutas con `\`: otra lectura, solo para las rutas, las pasa a `/`.
    gsub(/\\+/, "/", slashed); gsub(/["\047]/, "", slashed); gsub(/\n/, ";", slashed)
    paths = unquoted " ; " slashed
    print simple
    print normalize(simple " ; " split_text)
    print normalize(unquoted)
    print plain
    print unquoted
    print paths " ; " resolve(paths)
    # Quien llama comprueba que llegó hasta acá.
    print "QQQ%END"
}

# Las redirecciones no son argumentos; paréntesis, llaves y backticks no esconden un comando.
function normalize(s,    out, low, word) {
    gsub(/&>>?|[0-9]*(>>|>[|]|>&|>|<>|<&)/, ">", s)
    gsub(/>[ \t\r\f\v]*[^] \t\r\f\v;|&<>()`]*/, " ", s)
    # `<<` es un heredoc, no una redirección de archivo.
    while (match(s, /(^|[^<])<[ \t\r\f\v]*[^] \t\r\f\v;|&<>()`]+/)) {
        out = out (substr(s, RSTART, 1) == "<" ? "" : substr(s, 1, RSTART)) " "
        s = substr(s, RSTART + RLENGTH)
    }
    s = out s; out = ""
    # En Windows `GIT`, `git.exe` y `npm.cmd` son el mismo programa.
    low = tolower(s)
    while (match(low, /(^|[^[:alnum:]_.-])(git|gh|glab|npm|pnpm|bun|yarn|pip3?|python[0-9.]*|py|node|ruby|perl|curl|wget)([.](exe|cmd|bat|ps1))?([^[:alnum:]_.-]|$)/)) {
        word = substr(low, RSTART, RLENGTH)
        sub(/[.](exe|cmd|bat|ps1)/, "", word)
        out = out substr(s, 1, RSTART - 1) word
        s = substr(s, RSTART + RLENGTH); low = substr(low, RSTART + RLENGTH)
    }
    s = out s
    gsub(/[\t(){}]/, " ", s); gsub(/`/, ";", s)
    return s
}

# La ruta como la abre el sistema: sin `//`, `/./` ni `x/../`.
function resolve(s,    changed, rounds) {
    do {
        # Cada vuelta relee todo: con miles tardaría minutos.
        if (++rounds > 1000) exit 4
        changed = gsub(/\/(\.\/)*\//, "/", s) + gsub(/\/\.\//, "/", s)
        changed += sub(/\/[^] \t\r\f\v\/;|&<>()]+\/\.\.\//, "/", s)
    } while (changed)
    return s
}
