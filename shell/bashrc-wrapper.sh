# TabWatch: rcfile wrapper for bash (Git Bash on Windows, bash on macOS/Linux).
# Replays the login shell startup sequence, then adds cwd reporting (OSC 7)
# so TabWatch knows which directory the tab is in and when the prompt returns.
[ -f /etc/profile ] && . /etc/profile
if [ -f ~/.bash_profile ]; then . ~/.bash_profile
elif [ -f ~/.bash_login ]; then . ~/.bash_login
elif [ -f ~/.profile ]; then . ~/.profile
elif [ -f ~/.bashrc ]; then . ~/.bashrc
fi

# OSC 7: file://<host><absolute path>, with % and spaces percent-encoded.
# Git Bash: `pwd -W` gives C:/x -> file://host/C:/x (as always). Elsewhere: $PWD -> file://host/home/x.
__tabwatch_osc7() {
  local p
  if p=$(pwd -W 2>/dev/null); then p="/$p"; else p=$PWD; fi
  p=${p//\%/%25}
  p=${p// /%20}
  printf '\033]7;file://%s%s\033\\' "${HOSTNAME:-localhost}" "$p"
}
# PROMPT_COMMAND may be an array (bash >= 5.1): prepend to the array instead of flattening it.
if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
  case " ${PROMPT_COMMAND[*]} " in
    *" __tabwatch_osc7 "*) ;;
    *) PROMPT_COMMAND=(__tabwatch_osc7 "${PROMPT_COMMAND[@]}") ;;
  esac
else
  case ";${PROMPT_COMMAND};" in
    *";__tabwatch_osc7;"*) ;;
    *) PROMPT_COMMAND="__tabwatch_osc7${PROMPT_COMMAND:+;$PROMPT_COMMAND}" ;;
  esac
fi
