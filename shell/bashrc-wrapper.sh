# TabWatch: rcfile wrapper for Git Bash.
# Replays the login shell startup sequence, then adds cwd reporting (OSC 7)
# so TabWatch knows which directory the tab is in and when the prompt returns.
[ -f /etc/profile ] && . /etc/profile
if [ -f ~/.bash_profile ]; then . ~/.bash_profile
elif [ -f ~/.bash_login ]; then . ~/.bash_login
elif [ -f ~/.profile ]; then . ~/.profile
elif [ -f ~/.bashrc ]; then . ~/.bashrc
fi

__tabwatch_osc7() {
  printf '\033]7;file://%s/%s\033\\' "${HOSTNAME:-localhost}" "$(pwd -W 2>/dev/null || pwd)"
}
case ";${PROMPT_COMMAND};" in
  *";__tabwatch_osc7;"*) ;;
  *) PROMPT_COMMAND="__tabwatch_osc7${PROMPT_COMMAND:+;$PROMPT_COMMAND}" ;;
esac
