# TabWatch zsh integration: see .zshenv in this folder.
# /etc/zshrc (macOS) sets HISTFILE from ZDOTDIR, which is this folder right now: use the user's.
[[ $HISTFILE == $TABWATCH_ZDOTDIR/.zsh_history ]] && HISTFILE=$TABWATCH_USER_ZDOTDIR/.zsh_history
if [[ -n $TABWATCH_COMPINIT ]]; then
  # Debian/Ubuntu global compinit, skipped in /etc/zsh/zshrc (see .zshenv): same thing, user's ZDOTDIR.
  unset skip_global_compinit TABWATCH_COMPINIT
  ZDOTDIR=$TABWATCH_USER_ZDOTDIR
  autoload -U compinit && compinit
  ZDOTDIR=$TABWATCH_ZDOTDIR
fi
if [[ -f $TABWATCH_USER_ZDOTDIR/.zshrc ]]; then
  ZDOTDIR=$TABWATCH_USER_ZDOTDIR
  source "$ZDOTDIR/.zshrc"
  ZDOTDIR=$TABWATCH_ZDOTDIR
fi
[[ $HISTFILE == $TABWATCH_ZDOTDIR/.zsh_history ]] && HISTFILE=$TABWATCH_USER_ZDOTDIR/.zsh_history

# OSC 7 on every prompt: file://<host><absolute path>, with % and spaces percent-encoded.
__tabwatch_osc7() {
  local p=${PWD//\%/%25}
  p=${p// /%20}
  printf '\033]7;file://%s%s\033\\' "${HOST:-localhost}" "$p"
}
autoload -Uz add-zsh-hook 2>/dev/null && add-zsh-hook precmd __tabwatch_osc7 || precmd_functions+=(__tabwatch_osc7)

# Not a login shell: .zlogin won't run, so hand ZDOTDIR back to the user now.
if [[ ! -o login ]]; then
  if [[ $TABWATCH_USER_ZDOTDIR == $HOME ]]; then unset ZDOTDIR; else ZDOTDIR=$TABWATCH_USER_ZDOTDIR; fi
fi
