//! Comandos que «Su espacio» ejecuta sin preguntar.
//!
//! Se aprueba solo lo que se entiende por completo. El texto lo puede leer Bash o PowerShell, que no dividen
//! igual una línea: ante cualquier construcción que leerían de forma distinta (comillas escapadas,
//! paréntesis, bloques, separadores escapados…) se pregunta. Los programas de lectura que además pueden
//! escribir archivos, enviar datos o lanzar otro programa tienen una lista cerrada de opciones: una que no
//! esté en la lista, abreviada o que salga de una variable también se consulta.

/// Palabra de un comando ya sin comillas. `dynamic`: la shell puede convertirla en otra cosa.
#[derive(Default)]
pub(super) struct Word {
    pub text: String,
    dynamic: bool,
}

const WHERE: &str = "where-object";

/// Divide un comando en segmentos y palabras. `None` si contiene algo que no se puede leer con certeza.
pub(super) fn segments(command: &str) -> Option<Vec<Vec<Word>>> {
    // Redirecciones, sustituciones, comillas escapadas y comillas tipográficas (PowerShell las admite).
    if command.contains(['>', '`']) || ["$(", "\\\"", "\\'"].iter().any(|s| command.contains(s)) {
        return None;
    }
    if command.chars().any(|c| ('\u{2018}'..='\u{201e}').contains(&c)) {
        return None;
    }
    let chars: Vec<char> = command.chars().collect();
    let (mut out, mut words) = (vec![], vec![]);
    let mut word: Option<Word> = None;
    let mut quote: Option<char> = None;
    // PowerShell separa en dos argumentos `"a"b`; Bash los une.
    let (mut quoted_start, mut closed) = (false, false);
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        i += 1;
        let expands = next.is_some_and(|n| n.is_alphanumeric() || "_{'\"?@*#!-:$".contains(n));
        if let Some(q) = quote {
            let current = word.get_or_insert_with(Word::default);
            if c == q {
                quote = None;
                closed = true;
            } else if matches!(c, '\n' | '\r') {
                return None;
            } else {
                current.dynamic |= q == '"' && c == '$' && expands && current.text.is_empty();
                current.text.push(c);
            }
            continue;
        }
        if c.is_whitespace() || matches!(c, ';' | '&' | '|') {
            words.extend(word.take());
            (quoted_start, closed) = (false, false);
            if !words.is_empty() && matches!(c, ';' | '&' | '|' | '\n' | '\r') {
                out.push(std::mem::take(&mut words));
            }
            continue;
        }
        let fresh = word.is_none();
        let in_filter = words.first().is_some_and(|w: &Word| w.text.eq_ignore_ascii_case(WHERE));
        let current = word.get_or_insert_with(Word::default);
        if matches!(c, '\'' | '"') {
            quoted_start |= fresh;
            quote = Some(c);
            continue;
        }
        current.dynamic |= quoted_start && closed;
        match c {
            '\\' => match next {
                Some(';' | '&' | '|' | '\n' | '\r') => return None,
                // Los paréntesis de `find`, sueltos.
                Some(p @ ('(' | ')')) if fresh && chars.get(i + 1).is_none_or(|c| c.is_whitespace()) => {
                    current.text.push(p);
                    i += 1;
                    continue;
                }
                Some(' ' | '\t') => current.dynamic = true,
                Some('-') if fresh => current.dynamic = true,
                _ => {}
            },
            '^' if matches!(next, Some('&' | '|')) => return None,
            '^' if fresh && next == Some('-') => current.dynamic = true,
            '(' | ')' | '}' => return None,
            '{' => {
                let end = i + chars[i..].iter().position(|c| *c == '}')?;
                let inner: String = chars[i..end].iter().collect();
                let variable = current.text.ends_with('$') && inner.chars().all(|c| c.is_alphanumeric() || matches!(c, '_' | ':'));
                let alternatives = !fresh
                    && !current.text.ends_with(['@', '$'])
                    && inner.contains(',')
                    && !inner.contains(|c: char| c.is_whitespace() || "{'\";|&()$".contains(c));
                if !(variable || alternatives || (fresh && in_filter && is_plain_filter(&inner))) {
                    return None;
                }
                current.dynamic = true;
                current.text.push('{');
                current.text.push_str(&inner);
                current.text.push('}');
                i = end + 1;
                continue;
            }
            '$' if expands => current.dynamic = true,
            '*' | '?' | '[' if fresh || current.text.starts_with('-') => current.dynamic = true,
            // PowerShell acepta estos guiones como el normal delante de un parámetro.
            '\u{2013}'..='\u{2015}' if fresh => current.dynamic = true,
            _ => {}
        }
        current.text.push(c);
    }
    if quote.is_some() {
        return None;
    }
    words.extend(word);
    if !words.is_empty() {
        out.push(words);
    }
    Some(out)
}

/// `{ $_.Name -like '*.rs' }`: compara propiedades, sin llamar a nada ni asignar.
fn is_plain_filter(inner: &str) -> bool {
    inner.trim_start().starts_with("$_")
        && !inner.contains(['(', ')', '[', ']', '{', '=', ';', '|', '&', '\n', '\r'])
        && !inner.contains("++")
        && !inner.contains("--")
        && inner.matches('\'').count() % 2 == 0
        && inner.matches('"').count() % 2 == 0
}

/// Opciones admitidas de un programa. Las cortas sin valor se pueden juntar (`-sSL`).
struct Options {
    flags: &'static str,
    valued: &'static str,
    long: &'static [&'static str],
    long_valued: &'static [&'static str],
}

const CURL: Options = Options {
    flags: "sSLfIivkg46N#V",
    valued: "HAemw",
    long: &[
        "silent", "show-error", "location", "fail", "fail-with-body", "head", "include", "verbose", "insecure", "globoff",
        "ipv4", "ipv6", "no-buffer", "progress-bar", "no-progress-meter", "compressed", "http1.1", "http2", "tlsv1.2", "version",
    ],
    long_valued: &[
        "header", "user-agent", "referer", "max-time", "connect-timeout", "retry", "retry-delay", "retry-max-time",
        "max-redirs", "write-out", "url",
    ],
};

const SORT: Options = Options {
    flags: "bdfgiMhnRrVcCmsuz",
    valued: "kt",
    long: &[
        "unique", "reverse", "numeric-sort", "general-numeric-sort", "human-numeric-sort", "version-sort", "month-sort", "random-sort",
        "ignore-case", "ignore-leading-blanks", "ignore-nonprinting", "dictionary-order", "check", "merge", "stable", "zero-terminated",
        "version", "help",
    ],
    long_valued: &["key", "field-separator", "sort"],
};

const UNIQ: Options = Options {
    flags: "cdDiuz",
    valued: "fsw",
    long: &["count", "repeated", "unique", "ignore-case", "zero-terminated", "version", "help"],
    long_valued: &["skip-fields", "skip-chars", "check-chars"],
};

const RG: Options = Options {
    flags: "acFhHiIlLnNopPqsSuUvVwx0.",
    valued: "ABCefgjmMrtTdE",
    long: &[
        "files", "hidden", "no-ignore", "no-ignore-vcs", "no-ignore-parent", "no-ignore-global", "unrestricted", "follow",
        "ignore-case", "smart-case", "case-sensitive", "glob-case-insensitive", "fixed-strings", "word-regexp", "line-regexp",
        "invert-match", "multiline", "multiline-dotall", "pcre2", "crlf", "text", "line-number", "no-line-number", "column", "count",
        "count-matches", "files-with-matches", "files-without-match", "only-matching", "with-filename", "no-filename", "heading",
        "no-heading", "vimgrep", "pretty", "trim", "null", "passthru", "json", "stats", "quiet", "no-messages", "no-config",
        "one-file-system", "type-list", "version", "help",
    ],
    long_valued: &[
        "glob", "iglob", "type", "type-not", "regexp", "file", "replace", "encoding", "engine", "threads", "color", "colors", "sort",
        "sortr", "context", "after-context", "before-context", "max-count", "max-depth", "max-columns", "max-filesize",
        "context-separator", "path-separator",
    ],
};

const FD: Options = Options {
    flags: "HIusigFaLp01hVq",
    valued: "dteESjc",
    long: &[
        "hidden", "no-ignore", "no-ignore-vcs", "unrestricted", "case-sensitive", "ignore-case", "glob", "regex", "fixed-strings",
        "absolute-path", "follow", "full-path", "print0", "quiet", "one-file-system", "version", "help",
    ],
    long_valued: &[
        "max-depth", "min-depth", "exact-depth", "type", "extension", "exclude", "size", "changed-within", "changed-before", "color",
        "max-results", "threads", "base-directory", "path-separator",
    ],
};

/// Opciones con valor y argumentos sueltos, si todas las opciones están en la lista.
fn listed<'a>(args: &'a [Word], options: &Options) -> Option<(Vec<(&'a str, &'a str)>, Vec<&'a str>)> {
    let (mut values, mut loose) = (vec![], vec![]);
    let mut rest = args.iter().map(|w| w.text.as_str());
    while let Some(arg) = rest.next() {
        if arg == "--" {
            loose.extend(rest.by_ref());
        } else if let Some(long) = arg.strip_prefix("--") {
            match long.split_once('=') {
                Some((name, value)) if options.long_valued.contains(&name) => values.push((name, value)),
                None if options.long_valued.contains(&long) => values.push((long, rest.next()?)),
                None if options.long.contains(&long) => {}
                _ => return None,
            }
        } else if arg.len() > 1 && arg.starts_with('-') {
            for (at, c) in arg.char_indices().skip(1) {
                if options.valued.contains(c) {
                    let attached = &arg[at + c.len_utf8()..];
                    values.push((&arg[at..at + c.len_utf8()], if attached.is_empty() { rest.next()? } else { attached }));
                    break;
                }
                if !options.flags.contains(c) {
                    return None;
                }
            }
        } else {
            loose.push(arg);
        }
    }
    Some((values, loose))
}

const FIND_TESTS: [&str; 34] = [
    "-true", "-false", "-print", "-print0", "-ls", "-prune", "-quit", "-empty", "-not", "!", "-a", "-and", "-o", "-or", ",", "(", ")",
    "-depth", "-d", "-mount", "-xdev", "-nouser", "-nogroup", "-readable", "-writable", "-executable", "-follow", "-daystart", "-noleaf",
    "-warn", "-nowarn", "-ignore_readdir_race", "-version", "--version",
];
const FIND_VALUED: [&str; 37] = [
    "-name", "-iname", "-path", "-ipath", "-wholename", "-iwholename", "-regex", "-iregex", "-regextype", "-lname", "-ilname", "-type",
    "-xtype", "-size", "-mtime", "-atime", "-ctime", "-mmin", "-amin", "-cmin", "-newer", "-anewer", "-cnewer", "-newermt", "-newerct",
    "-newerat", "-user", "-group", "-uid", "-gid", "-perm", "-links", "-inum", "-samefile", "-maxdepth", "-mindepth", "-printf",
];

fn find_only_looks(args: &[Word]) -> bool {
    let mut rest = args.iter().map(|w| w.text.as_str());
    let mut in_expression = false;
    while let Some(arg) = rest.next() {
        if !in_expression && matches!(arg, "-H" | "-L" | "-P") {
            continue;
        }
        if FIND_VALUED.contains(&arg) {
            if rest.next().is_none() {
                return false;
            }
        } else if !FIND_TESTS.contains(&arg) {
            // Las carpetas van delante de la expresión.
            if in_expression || arg.starts_with('-') {
                return false;
            }
            continue;
        }
        in_expression = true;
    }
    true
}

fn sort_only_prints(args: &[Word]) -> bool {
    // `sort` también es `Sort-Object` en PowerShell.
    let powershell = |w: &&Word| ["-descending", "-unique", "-property"].iter().any(|p| w.text.eq_ignore_ascii_case(p));
    let unix: Vec<Word> = args.iter().filter(|w| !powershell(w)).map(|w| Word { text: w.text.clone(), dynamic: w.dynamic }).collect();
    // `sort.exe` de Windows guarda con `/O archivo`.
    listed(&unix, &SORT).is_some_and(|(_, loose)| !loose.iter().any(|a| a.to_ascii_lowercase().starts_with("/o")))
}

fn curl_only_gets(args: &[Word]) -> bool {
    listed(args, &CURL).is_some_and(|(values, _)| {
        values.iter().all(|(name, value)| match *name {
            "H" | "header" => !value.starts_with('@'),
            "w" | "write-out" => !value.starts_with('@') && !value.contains("%output"),
            // En PowerShell 5.1 `curl` es `Invoke-WebRequest`, y `-me` sería `-Method`.
            "m" | "max-time" => value.parse::<f64>().is_ok(),
            _ => true,
        })
    })
}

fn web_request_only_gets(args: &[Word]) -> bool {
    let mut rest = args.iter().map(|w| w.text.to_ascii_lowercase());
    while let Some(arg) = rest.next() {
        if !arg.starts_with('-') {
            continue;
        }
        let (name, value) = arg.split_once(':').map_or((arg.as_str(), None), |(name, value)| (name, Some(value)));
        match name {
            "-usebasicparsing" | "-disablekeepalive" => {}
            "-uri" | "-timeoutsec" | "-maximumredirection" | "-useragent" => {
                if value.is_none_or(str::is_empty) && rest.next().is_none() {
                    return false;
                }
            }
            _ => return false,
        }
    }
    true
}

/// ¿Son de solo lectura los argumentos de un programa que podría hacer algo más? Los demás no se miran aquí.
pub(super) fn only_reads(program: &str, args: &[Word]) -> bool {
    let checked: fn(&[Word]) -> bool = match program {
        "curl" | "curl.exe" => curl_only_gets,
        "invoke-webrequest" | "iwr" | "invoke-restmethod" | "irm" => web_request_only_gets,
        "sort" => sort_only_prints,
        "uniq" => |args| listed(args, &UNIQ).is_some_and(|(_, loose)| loose.len() < 2),
        "rg" => |args| listed(args, &RG).is_some(),
        "fd" => |args| listed(args, &FD).is_some(),
        "find" => find_only_looks,
        // `-o` guarda en un archivo y `-R` guarda uno por carpeta.
        "tree" => |args| {
            !args.iter().any(|w| w.text.starts_with("--o") || (w.text.starts_with('-') && !w.text.starts_with("--") && w.text.contains(['o', 'R'])))
        },
        // Git admite `--output` abreviado.
        "git" => |args| !args.iter().any(|w| w.text.starts_with("--ou") && !w.text.starts_with("--output-indicator-")),
        _ => return true,
    };
    !args.iter().any(|w| w.dynamic) && checked(args)
}

/// Comprueba si un comando de terminal es seguro e inofensivo para auto-aprobarlo en «Su espacio».
/// Comandos con riesgo real (escrituras/borrados destructivos, `git push`, `npm publish`,
/// instalaciones globales, redirecciones o ejecución encadenada desconocida) devuelven `false`
/// para pedir confirmación al usuario.
pub fn is_safe_workspace_command(command: &str) -> bool {
    segments(command).is_some_and(|all| !all.is_empty() && all.iter().all(|words| is_safe_segment(words)))
}

fn is_safe_segment(words: &[Word]) -> bool {
    let Some((first, rest)) = words.split_first() else { return false };
    // `VAR=x programa` cambia lo que se ejecuta y `$X/ls` no se sabe qué es.
    if first.dynamic || first.text.contains('=') {
        return false;
    }
    let program = first.text.to_ascii_lowercase();
    let base = program.rsplit(['/', '\\']).next().unwrap_or(&program);
    let args: Vec<String> = rest.iter().map(|w| w.text.to_ascii_lowercase()).collect();
    let sub = args.first().map(String::as_str);
    let allowed = match base {
        // Navegación e inspección de solo lectura (Unix / Windows / PowerShell)
        "ls" | "dir" | "pwd" | "cd" | "pushd" | "popd" | "tree" | "stat" | "file"
        | "which" | "where" | "where.exe" | "echo" | "printf" | "cat" | "type"
        | "head" | "tail" | "wc" | "sort" | "uniq" | "cut" | "tr" | "diff"
        | "rg" | "grep" | "findstr" | "fd" | "find" | "date" | "whoami" | "hostname"
        | "uname" | "printenv"
        | "get-childitem" | "gci" | "get-content" | "gc" | "select-string" | "sls"
        | "test-path" | "get-location" | "gl" | "get-item" | "gi" | "get-date"
        | "measure-object" | "select-object" | "select" | WHERE
        | "format-table" | "ft" | "format-list" | "fl" | "out-string"
        | "convertfrom-json" | "convertto-json" | "write-output" | "write-host"
        | "curl" | "curl.exe" | "invoke-webrequest" | "iwr" | "invoke-restmethod" | "irm" => true,
        // Con argumentos, `env` ejecuta otro programa.
        "env" => args.is_empty(),
        "git" => matches!(
            sub,
            Some("status" | "diff" | "log" | "show" | "branch" | "tag" | "rev-parse" | "ls-files" | "describe" | "blame" | "shortlog" | "remote")
        ) && !args.iter().any(|a| matches!(a.as_str(), "-d" | "--delete" | "add" | "remove" | "set-url")),
        "npm" => matches!(sub, Some("test" | "run" | "ls" | "list" | "view" | "info" | "outdated" | "audit" | "--version" | "-v")),
        "pnpm" => matches!(sub, Some("test" | "run" | "ls" | "list" | "why" | "--version" | "-v")),
        "yarn" => matches!(sub, Some("test" | "run" | "info" | "why" | "--version" | "-v")),
        "cargo" => matches!(sub, Some("test" | "check" | "build" | "clippy" | "fmt" | "doc" | "metadata" | "tree" | "--version" | "-v")),
        "go" => matches!(sub, Some("test" | "vet" | "build" | "list" | "version")),
        "vitest" | "jest" | "pytest" | "tsc" | "eslint" | "prettier" | "rustc" => true,
        "node" | "python" | "python3" | "py" => args.len() == 1 && matches!(sub, Some("-v" | "--version")),
        _ => false,
    };
    allowed && only_reads(base, rest)
}
