# Separa lo que un comando de shell ejecuta de lo que es texto: lo citado pasa a ser un marcador; las
# sustituciones $(…) y `…` que haya adentro, y los heredocs, salen en líneas aparte.
# Si algo queda sin cerrar o es ambiguo sale con 1: quien llama bloquea, porque podría esconder algo.
BEGIN { SQ = "\047"; MARK = "QQQ%QQQ"; RESULT = "QQQ%SUB" }
{ text = text $0 "\n" }
END { scan(text, 1, 0); if (broken) exit 1; printf "%s", extra }

function fail() { broken = 1; return 0 }

# Recorre s desde i como comando. Con nested, termina en el `)` que cierra la sustitución y devuelve
# su posición.
function scan(s, i, nested,    c, d, j, n, out, last, w, depth, arith, brace, cases, base, odd_case, h, word, quoted, strip, only_text) {
    n = length(s)
    while (i <= n && !broken) {
        c = substr(s, i, 1); d = substr(s, i + 1, 1); last = substr(out, length(out))
        if (c == "\\") {
            # `%` no vale en una rama: un `\:` escondido no pasa por un nombre válido.
            if (d != "\n") out = out (d ~ /[[:alnum:]\/.-]/ ? d : "%")
            i += 2
        } else if (c == "$" && d == "$") {
            out = out "$$"; i += 2
        } else if (c == SQ || c == "\"" || c == "`" || (c == "$" && d == SQ)) {
            if (c == SQ) j = plain_end(s, i + 1)
            else if (c == "$") j = ansi_end(s, i + 2)
            else if (c == "`") j = backtick_end(s, i + 1)
            else j = double_end(s, i + 1, "\"")
            if (!j) return fail()
            out = out MARK; i = j + 1
        } else if (c == "#" && !brace && !arith && last ~ /^[ \t\n;]?$/) {
            while (i <= n && substr(s, i, 1) != "\n") i++
        } else if (c == "#" && !brace && !arith && last ~ /[(&|]/) {
            return fail()
        } else if (d == "(" && c ~ /[$<>]/ && !(c == "$" && substr(s, i + 2, 1) == "(")) {
            # Aparte: un `|` de adentro no corta los argumentos del comando de afuera.
            i = scan(s, i + 2, 1) + 1
            out = out (c == "$" ? "" : " ") RESULT
        } else if (c == "$" && d == "{") {
            brace++; out = out "${"; i += 2
        } else if (c == "}" && brace) {
            brace--; out = out c; i++
        } else if (c == "(" && d == "(" && (last == "$" || starts_command(out))) {
            arith++; out = out "(("; i += 2
        } else if (c == ")" && d == ")" && arith) {
            arith--; out = out "))"; i += 2
        } else if (substr(s, i, 3) == "<<<") {
            out = out "<<<"; i += 3
        } else if (c == "<" && d == "<" && !arith && !in_body) {
            i += 2; h++
            strip[h] = (substr(s, i, 1) == "-"); i += strip[h]
            while (substr(s, i, 1) ~ /[ \t]/) i++
            for (j = i; j <= n && substr(s, j, 1) !~ /[ \t\n;&|()<>]/; ) j++
            w = substr(s, i, j - i)
            if (w !~ /^(\\?[[:alnum:]_.-]+|\047[[:alnum:]_.-]+\047|"[[:alnum:]_.-]+")$/) return fail()
            quoted[h] = gsub(/["\\\047]/, "", w)
            word[h] = w
            out = out "<<" (quoted[h] ? MARK : w); i = j
        } else if (c == "\n" && h) {
            i++
            # "$(cat <<'X' … X)" es solo texto: así se escriben los mensajes de commit y los PR.
            only_text = nested == 2 && h == 1 && out ~ /^[ \t\n]*cat[ \t]*<<[^ \t|;&<>]+[ \t]*$/
            for (j = 1; j <= h; j++) i = heredoc(s, i, word[j], quoted[j], strip[j], only_text, nested)
            h = 0; out = out "\n"
        } else {
            if (nested && c ~ /[ce]/ && last !~ /[[:alnum:]_.\/$-]/) {
                w = substr(s, i, 5)
                if (w ~ /^case[ \t\n]/) {
                    if (starts_command(out)) base[++cases] = depth + 0
                    else odd_case = 1
                } else if (w ~ /^esac([^[:alnum:]_]|$)/ && cases && starts_command(out)) cases--
            } else if (nested && c == "(") {
                depth++
            } else if (nested && c == ")" && !(cases && depth + 0 == base[cases])) {
                if (!depth) {
                    if (arith || brace) return fail()
                    extra = extra out "\n"
                    # Un `case` que no pareció comando pudo cerrar antes de tiempo: se mira también el resto.
                    if (odd_case) extra = extra bare(substr(s, i + 1)) "\n"
                    return i
                }
                depth--
            }
            out = out c; i++
        }
    }
    if (nested || arith || brace) return fail()
    extra = extra out "\n"
    return 0
}

function starts_command(out,    t) {
    t = substr(out, length(out) > 12 ? length(out) - 11 : 1)
    sub(/[ \t]+$/, "", t)
    return t == "" || t ~ /[;&|(){\n]$/ || t ~ /(^|[^[:alnum:]_])(then|do|else|elif|if|while|until|time|in|!)$/
}

function bare(s) { gsub(/["\047]/, " ", s); return s }

function plain_end(s, i,    j) {
    j = index(substr(s, i), SQ)
    return j ? i + j - 1 : 0
}

function ansi_end(s, i,    c) {
    for (; i <= length(s); i++) {
        c = substr(s, i, 1)
        if (c == "\\") i++
        else if (c == SQ) return i
    }
    return 0
}

function backtick_end(s, i,    j, inner) {
    for (j = i; j <= length(s) && substr(s, j, 1) != "`"; j++)
        if (substr(s, j, 1) == "\\") j++
    if (j > length(s)) return 0
    inner = substr(s, i, j - i)
    gsub(/\\`/, "`", inner); gsub(/\\"/, "\"", inner)
    scan(inner, 1, 0)
    return broken ? 0 : j
}

# Fin del texto entre comillas dobles; lo que se ejecuta adentro se revisa aparte. Con term vacío
# (el cuerpo de un heredoc) recorre todo.
function double_end(s, i, term,    c, d, w) {
    for (; i <= length(s) && !broken; i++) {
        c = substr(s, i, 1); d = substr(s, i + 1, 1)
        if (c == "\\") i++
        else if (c == term) return i
        else if (c == "$" && d == "(") i = scan(s, i + 2, 2)
        else if (c == "`") i = backtick_end(s, i + 1)
        else if (c == "$" && d == "{") {
            w = substr(s, i + 2); sub(/}.*/, "", w)
            # `${ comando; }` se ejecuta, y con los dos tipos de comilla cada shell lo lee distinto.
            if (w ~ /^[ \t\n|]/ || (w ~ /\047/ && w ~ /"/)) return fail()
        }
        if (!i) return fail()
    }
    return term == "" ? i : 0
}

# Revisa el cuerpo de un heredoc como comandos (puede ir a un shell) y devuelve dónde sigue el texto.
function heredoc(s, i, word, quoted, strip, only_text, nested,    e, line, body, joined, before) {
    while (i <= length(s)) {
        e = index(substr(s, i), "\n")
        line = e ? substr(s, i, e - 1) : substr(s, i)
        i = e ? i + e : length(s) + 1
        if (strip) sub(/^\t+/, "", line)
        if (line == word && !joined) break
        # bash acepta `X)` como cierre dentro de una sustitución; zsh no.
        if (nested && index(line, word ")") == 1) { fail(); return i }
        joined = !quoted && line ~ /(^|[^\\])(\\\\)*\\$/
        body = body line "\n"
    }
    if (broken) return i
    # El cuerpo puede no ser shell: un apóstrofo suelto no es un error, y se mira sin comillas.
    before = extra; in_body++
    if (!only_text) scan(body, 1, 0)
    if (!quoted && !broken) double_end(body, 1, "")
    if (broken) { broken = 0; extra = before bare(body) "\n" }
    in_body--
    return i
}
