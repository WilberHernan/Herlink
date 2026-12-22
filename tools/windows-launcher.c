// I am only a doorway: find dist\cli.js next to this exe and run it with
// the system node, forwarding every argument untouched. All the real work
// stays in the JavaScript this launches — winget needs a real .exe for a
// portable package, and a .cmd shim is not one (its validator says so).
// windows.h first: shellapi.h needs the macros it defines
#include <windows.h>
#include <process.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(void) {
    char exePath[MAX_PATH];
    if (!GetModuleFileNameA(NULL, exePath, MAX_PATH)) return 1;
    char *slash = strrchr(exePath, '\\');
    if (!slash) return 1;
    *slash = '\0';

    char cliPath[MAX_PATH];
    if (snprintf(cliPath, MAX_PATH, "%s\\dist\\cli.js", exePath) >= MAX_PATH) return 1;
    if (GetFileAttributesA(cliPath) == INVALID_FILE_ATTRIBUTES) return 1;

    int argc = 0;
    LPWSTR *wide = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!wide) return 1;

    char **argv = calloc((size_t)argc + 2, sizeof(char *));
    if (!argv) return 1;
    argv[0] = "node";
    argv[1] = cliPath;
    for (int i = 1; i < argc; i++) {
        int len = WideCharToMultiByte(CP_UTF8, 0, wide[i], -1, NULL, 0, NULL, NULL);
        if (len <= 0) return 1;
        argv[i + 1] = malloc((size_t)len);
        if (!argv[i + 1]) return 1;
        WideCharToMultiByte(CP_UTF8, 0, wide[i], -1, argv[i + 1], len, NULL, NULL);
    }
    argv[argc + 1] = NULL;

    // _spawnvp searches PATH for node and quotes the arguments itself; the
    // child inherits this console, so the TUI behaves exactly as if herlink
    // had been launched directly. Its exit code becomes ours.
    return _spawnvp(_P_WAIT, "node", argv);
}
