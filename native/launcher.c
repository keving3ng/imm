#include <dlfcn.h>
#include <fcntl.h>
#include <pwd.h>
#include <stdlib.h>
#include <string.h>
#include <sys/param.h>
#include <unistd.h>

#define FRAMEWORK_PATH "@executable_path/../Frameworks/Electron Framework.framework/Electron Framework"

typedef int (*electron_main)(int argc, char **argv);
extern char **environ;

static int fill_closed_descriptors(void) {
  for (int descriptor = STDIN_FILENO; descriptor <= STDERR_FILENO; descriptor++) {
    if (fcntl(descriptor, F_GETFD) == -1 && open("/dev/null", O_RDWR) != descriptor) return 0;
  }
  return 1;
}

static int is_expected(const char *argument) {
  return strcmp(argument, "--self-check") == 0 || strncmp(argument, "-psn_", 5) == 0;
}

int main(int argc, char **argv) {
  static char *no_variables[] = {NULL};
  char temporary_folder[MAXPATHLEN];
  struct passwd *account;

  if (!fill_closed_descriptors()) return 1;
  account = getpwuid(getuid());
  if (argc > 2 || (argc == 2 && !is_expected(argv[1]))) return 1;
  if (account == NULL) return 1;
  if (confstr(_CS_DARWIN_USER_TEMP_DIR, temporary_folder, sizeof temporary_folder) == 0) return 1;

  environ = no_variables;
  if (setenv("HOME", account->pw_dir, 1) != 0) return 1;
  if (setenv("USER", account->pw_name, 1) != 0) return 1;
  if (setenv("LOGNAME", account->pw_name, 1) != 0) return 1;
  if (setenv("TMPDIR", temporary_folder, 1) != 0) return 1;
  if (setenv("PATH", "/usr/bin:/bin:/usr/sbin:/sbin", 1) != 0) return 1;

  void *framework = dlopen(FRAMEWORK_PATH, RTLD_NOW | RTLD_GLOBAL);
  if (framework == NULL) return 1;
  electron_main start = (electron_main)dlsym(framework, "ElectronMain");
  if (start == NULL) return 1;
  return start(argc, argv);
}
