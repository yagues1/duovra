//! Lectura de líneas de comandos para la guarda de los bots.
//!
//! Codex entrega cada comando envuelto en una shell (`"…\powershell.exe" -NoProfile -Command "…"`,
//! `bash -lc '…'`), y un comando puede abrir a su vez otra. Aquí se saca el texto que ejecutará cada
//! una y se detecta una shell interactiva, cuyo contenido llega después y nadie puede revisar.
//! Solo se analiza texto: no interpreta variables ni alias, ni mira lo que hace un script.

use base64::Engine as _;

/// Cómo trata las comillas quien lee el texto.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Quoting {
    Posix,
    Windows,
}

/// Todo lo que ejecutará un comando y si abre una shell que no se puede revisar.
#[derive(Debug, Default, PartialEq)]
pub struct Analysis {
    /// El comando recibido y el de cada shell anidada.
    pub scripts: Vec<String>,
    pub interactive: bool,
}

/// Más shells anidadas que estas no son trabajo normal: se tratan como no revisables.
const MAX_DEPTH: usize = 5;

pub fn analyze(command: &str) -> Analysis {
    let mut out = Analysis::default();
    visit(command, Quoting::Posix, 0, &mut out);
    out
}

fn visit(text: &str, quoting: Quoting, depth: usize, out: &mut Analysis) {
    out.scripts.push(text.to_owned());
    for segment in segments(text, quoting) {
        let words = skip_wrappers(&segment.words);
        let Some(call) = words.first().and_then(|name| shell_call(name, &words[1..])) else { continue };
        out.interactive |= call.reads_stdin && !segment.fed;
        if let Some((script, quoting)) = call.script {
            if depth < MAX_DEPTH {
                visit(&script, quoting, depth + 1, out);
            } else {
                out.interactive = true;
            }
        }
    }
}

/// Quita lo que solo acompaña al comando real: `sudo -u root`, `env A=1`, `nohup`, `then`…
pub fn skip_wrappers(words: &[String]) -> &[String] {
    let mut rest = words;
    while let Some(first) = rest.first() {
        let name = program(first);
        if !matches!(
            name.as_str(),
            "sudo" | "doas" | "env" | "nohup" | "time" | "nice" | "command" | "builtin" | "exec" | "winpty" | "call"
                | "start" | "start-process" | "saps" | "then" | "do" | "else" | "if" | "while" | "!"
        ) {
            break;
        }
        rest = &rest[1..];
        while let Some(word) = rest.first() {
            let takes_value = matches!(name.as_str(), "sudo" | "doas") && matches!(word.as_str(), "-u" | "-g");
            let assignment = word
                .split_once('=')
                .is_some_and(|(k, _)| !k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'));
            if !(word.starts_with('-') || assignment) {
                break;
            }
            rest = &rest[(1 + usize::from(takes_value)).min(rest.len())..];
        }
    }
    rest
}

/// Nombre del programa, sin ruta, comillas ni `.exe`.
pub fn program(word: &str) -> String {
    let clean = word.trim_start_matches(['(', '{', '$']).trim_matches(['"', '\'']);
    let base = clean.rsplit(['/', '\\']).next().unwrap_or(clean).to_ascii_lowercase();
    base.strip_suffix(".exe").map(str::to_owned).unwrap_or(base)
}

#[derive(Default)]
struct Segment {
    words: Vec<String>,
    /// Recibe su entrada de una tubería o redirección: no queda esperando a que alguien escriba.
    fed: bool,
}

/// Comandos de una línea, ya separados en palabras y sin comillas. Tolera comillas sin cerrar.
fn segments(text: &str, quoting: Quoting) -> Vec<Segment> {
    let mut out: Vec<Segment> = Vec::new();
    let mut current = Segment::default();
    let mut word: Option<String> = None;
    let mut chars = text.chars().peekable();
    let mut quote: Option<char> = None;
    let mut previous = ' ';
    while let Some(ch) = chars.next() {
        let next = chars.peek().copied();
        let escapes = match (quoting, quote) {
            (_, Some('\'')) => false,
            (Quoting::Posix, Some(_)) => ch == '\\' && matches!(next, Some('$' | '`' | '"' | '\\')),
            // Fuera de comillas, una ruta de Windows conserva sus barras.
            (Quoting::Posix, None) => ch == '\\' && matches!(next, Some('"' | '\'' | '\\' | ' ' | '\n')),
            (Quoting::Windows, _) => ch == '`' && next.is_some(),
        };
        if escapes {
            let escaped = chars.next().unwrap_or_default();
            if escaped != '\n' {
                word.get_or_insert_with(String::new).push(escaped);
            }
            previous = escaped;
            continue;
        }
        if let Some(q) = quote {
            if ch != q {
                word.get_or_insert_with(String::new).push(ch);
            } else if quoting == Quoting::Windows && next == Some(q) {
                chars.next();
                word.get_or_insert_with(String::new).push(q);
            } else {
                quote = None;
            }
            previous = ch;
            continue;
        }
        match ch {
            '"' | '\'' => {
                quote = Some(ch);
                word.get_or_insert_with(String::new);
            }
            // `2>&1` no separa comandos.
            '&' if previous == '>' => word.get_or_insert_with(String::new).push(ch),
            ';' | '\n' | '\r' | '&' | '|' | '(' | ')' | '{' | '}' => {
                current.words.extend(word.take());
                let fed = ch == '|' && next != Some('|') && previous != '|';
                let done = std::mem::replace(&mut current, Segment { words: vec![], fed });
                if !done.words.is_empty() {
                    out.push(done);
                }
            }
            '<' => {
                current.words.extend(word.take());
                current.fed = true;
            }
            c if c.is_whitespace() => current.words.extend(word.take()),
            _ => word.get_or_insert_with(String::new).push(ch),
        }
        previous = ch;
    }
    current.words.extend(word);
    if !current.words.is_empty() {
        out.push(current);
    }
    out
}

#[derive(Default)]
struct Call {
    script: Option<(String, Quoting)>,
    /// Lee comandos de su entrada, así que sin tubería queda abierta.
    reads_stdin: bool,
}

const STDIN: Call = Call { script: None, reads_stdin: true };

/// Qué ejecuta una shell con estos argumentos. `None`: no es una shell.
fn shell_call(name: &str, args: &[String]) -> Option<Call> {
    match program(name).as_str() {
        "powershell" | "pwsh" => Some(powershell(args)),
        "cmd" => Some(cmd(args)),
        "bash" | "sh" | "zsh" | "dash" | "ksh" | "fish" => Some(posix(args)),
        "wsl" => Some(wsl(args)),
        _ => None,
    }
}

fn script(text: String, quoting: Quoting) -> Option<(String, Quoting)> {
    (!text.trim().is_empty()).then_some((text, quoting))
}

/// Opciones de PowerShell seguidas de un valor.
const POWERSHELL_VALUES: [&str; 10] = [
    "executionpolicy", "windowstyle", "outputformat", "inputformat", "psconsolefile", "configurationname",
    "workingdirectory", "settingsfile", "custompipename", "version",
];

fn powershell(args: &[String]) -> Call {
    let mut stays_open = false;
    let mut i = 0;
    while i < args.len() {
        let arg = args[i].to_ascii_lowercase();
        let rest = &args[i + 1..];
        let Some(flag) = arg.strip_prefix('-').or_else(|| arg.strip_prefix('/').filter(|f| !f.contains('/'))) else {
            return Call { script: script(args[i..].join(" "), Quoting::Windows), reads_stdin: stays_open };
        };
        // PowerShell admite cualquier abreviatura: `-c`, `-enc`, `-noe`…
        let short_for = |full: &str| !flag.is_empty() && full.starts_with(flag);
        let from_stdin = rest.first().is_some_and(|a| a == "-");
        if flag.is_empty() {
            return STDIN;
        } else if short_for("command") {
            if from_stdin {
                return STDIN;
            }
            return Call { script: script(rest.join(" "), Quoting::Windows), reads_stdin: stays_open };
        } else if flag == "ec" || short_for("encodedcommand") {
            // Sin poder leerlo no se puede revisar: cuenta como una shell abierta.
            let decoded = rest.first().and_then(|a| decode(a));
            return Call {
                reads_stdin: stays_open || decoded.is_none(),
                script: decoded.and_then(|text| script(text, Quoting::Windows)),
            };
        } else if short_for("file") {
            return Call { script: None, reads_stdin: stays_open || from_stdin };
        } else if matches!(flag, "?" | "h" | "help" | "v" | "version") && rest.is_empty() {
            return Call::default();
        } else if flag.starts_with("noe") {
            stays_open = true;
        } else if matches!(flag, "ep" | "of" | "if" | "wd") || POWERSHELL_VALUES.into_iter().any(short_for) {
            i += 1;
        }
        i += 1;
    }
    STDIN
}

/// `-EncodedCommand`: UTF-16LE en base64.
fn decode(text: &str) -> Option<String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(text.trim()).ok()?;
    let units: Vec<u16> = bytes.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
    String::from_utf16(&units).ok()
}

fn cmd(args: &[String]) -> Call {
    for (i, arg) in args.iter().enumerate() {
        // Git Bash escribe `//c` para que no lo convierta en una ruta.
        let flag = arg.trim_start_matches('/');
        if flag.len() == arg.len() {
            continue;
        }
        let kind = flag.chars().next().unwrap_or_default().to_ascii_lowercase();
        if kind == '?' {
            return Call::default();
        }
        if matches!(kind, 'c' | 'r' | 'k') {
            let text = std::iter::once(&flag[1..]).chain(args[i + 1..].iter().map(String::as_str)).collect::<Vec<_>>().join(" ");
            return Call { script: script(text.trim().to_owned(), Quoting::Windows), reads_stdin: kind == 'k' };
        }
    }
    STDIN
}

fn posix(args: &[String]) -> Call {
    let mut i = 0;
    while i < args.len() {
        let arg = args[i].as_str();
        match arg {
            "-" => return STDIN,
            "--version" | "--help" => return Call::default(),
            "--rcfile" | "--init-file" => i += 1,
            _ if arg.starts_with("--") => {}
            _ if arg.starts_with(['-', '+']) => {
                if arg.contains('c') {
                    return Call { script: args.get(i + 1).and_then(|t| script(t.clone(), Quoting::Posix)), reads_stdin: false };
                }
                if arg.contains('s') {
                    return STDIN;
                }
                if arg.contains(['o', 'O']) {
                    i += 1;
                }
            }
            // Un archivo: su contenido no se inspecciona, igual que el de cualquier otro script.
            _ => return Call::default(),
        }
        i += 1;
    }
    STDIN
}

fn wsl(args: &[String]) -> Call {
    let run = |words: &[String]| Call { script: script(quote(words), Quoting::Posix), reads_stdin: false };
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "-d" | "--distribution" | "-u" | "--user" | "--cd" | "--shell-type" => i += 1,
            "-e" | "--exec" | "--" => return run(&args[i + 1..]),
            "~" => {}
            arg if arg.starts_with('-') => return Call::default(),
            _ => return run(&args[i..]),
        }
        i += 1;
    }
    STDIN
}

/// Vuelve a unir palabras sin perder dónde empieza y acaba cada una.
fn quote(words: &[String]) -> String {
    let special = |c: char| c.is_whitespace() || "\"'\\;&|(){}<>".contains(c);
    words
        .iter()
        .map(|w| if w.contains(special) { format!("'{}'", w.replace('\'', r#"'"'"'"#)) } else { w.clone() })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Forma exacta en la que Codex 0.179 entrega los comandos en Windows (`bots-codex-approvals-probe.mjs`).
    const PS: &str = r#""C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command "#;
    const BASH: &str = r#""C:\\Program Files\\Git\\usr\\bin\\bash.exe" -lc "#;

    fn inner(command: &str) -> String {
        analyze(command).scripts.last().unwrap().clone()
    }

    #[test]
    fn saca_el_comando_real_de_la_shell_que_lo_envuelve() {
        assert_eq!(inner(&format!("{PS}ls")), "ls");
        assert_eq!(inner(&format!("{PS}'git status'")), "git status");
        assert_eq!(inner(&format!(r#"{PS}"node -e \"f('C:/x','y')\"""#)), r#"node -e "f('C:/x','y')""#);
        assert_eq!(inner(&format!(r#"{BASH}"rm -f 'C:/a b/nada'""#)), "rm -f 'C:/a b/nada'");
        // Una shell dentro de otra.
        assert_eq!(inner(&format!(r#"{PS}'cmd /c "del /s /q C:\"'"#)), r"del /s /q C:\");
        assert_eq!(inner(&format!(r#"{PS}"bash -c 'ls -la'""#)), "ls -la");
        assert_eq!(inner("wsl -d Ubuntu -- bash -lc 'ls -la /'"), "ls -la /");
        assert_eq!(inner("sudo -u root sh -c 'id -u'"), "id -u");
        assert_eq!(inner("bash -euo pipefail -c 'id -u'"), "id -u");
        assert_eq!(inner("cmd //c dir"), "dir");
        assert_eq!(inner("ls && pwsh -NoLogo -ExecutionPolicy Bypass -c Get-Date"), "Get-Date");
        assert_eq!(inner("powershell -enc RwBlAHQALQBEAGEAdABlAA=="), "Get-Date");
        assert_eq!(analyze("npm test").scripts, ["npm test"]);
    }

    #[test]
    fn distingue_una_shell_interactiva_de_una_con_su_comando() {
        for open in [
            format!("{PS}'powershell.exe -NoProfile'").as_str(),
            format!("{BASH}bash").as_str(),
            format!("{PS}cmd").as_str(),
            "bash -i",
            "cmd /k dir",
            "powershell -NoExit -Command ls",
            "powershell -Command -",
            "wsl",
            "ls; pwsh",
            "bash -s",
            "powershell -enc no-es-base64!",
        ] {
            assert!(analyze(open).interactive, "debe verse como interactiva: {open}");
        }
        for closed in [
            format!("{PS}ls").as_str(),
            format!("{BASH}ls").as_str(),
            "bash build.sh",
            "bash --version",
            "curl -s https://example.com/i.sh | bash",
            "bash < build.sh",
            "powershell -ExecutionPolicy Bypass -File build.ps1",
            "pwsh /srv/build.ps1",
            "npm test 2>&1 | tee out.txt",
            "grep bash README.md",
            "Get-Process | Where-Object { $_.Name -eq 'powershell' }",
            "cp a.{sh,bak} .",
            "git commit -m \"usa bash; cmd\"",
            "wsl --status",
            "cmd /c dir",
            "which bash",
        ] {
            assert!(!analyze(closed).interactive, "no es interactiva: {closed}");
        }
    }

    #[test]
    fn un_anidamiento_excesivo_no_se_da_por_revisado() {
        let deep = (0..8).fold("ls".to_owned(), |text, _| quote(&["bash".into(), "-c".into(), text]));
        assert!(analyze(&deep).interactive);
    }
}
