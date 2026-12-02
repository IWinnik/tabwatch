# TabWatch zsh integration. TabWatch starts zsh with ZDOTDIR pointing at this folder, so zsh reads
# these wrappers. Each one sources the user's real file from TABWATCH_USER_ZDOTDIR (default: $HOME)
# and points ZDOTDIR back here, so zsh keeps reading the next wrapper. .zshrc adds the OSC 7
# prompt hook that tells TabWatch the tab's directory; the last file restores the user's ZDOTDIR.
TABWATCH_ZDOTDIR=$ZDOTDIR
if [[ -z $TABWATCH_USER_ZDOTDIR || $TABWATCH_USER_ZDOTDIR == $TABWATCH_ZDOTDIR ]]; then
  TABWATCH_USER_ZDOTDIR=$HOME
fi
if [[ -f $TABWATCH_USER_ZDOTDIR/.zshenv ]]; then
  ZDOTDIR=$TABWATCH_USER_ZDOTDIR
  source "$ZDOTDIR/.zshenv"
  TABWATCH_USER_ZDOTDIR=$ZDOTDIR   # the user's .zshenv may move ZDOTDIR (e.g. ~/.config/zsh)
  ZDOTDIR=$TABWATCH_ZDOTDIR
fi
# Debian/Ubuntu: /etc/zsh/zshrc runs compinit before our .zshrc, while ZDOTDIR still points here,
# so its completion dump would be written into this folder. Skip it there; .zshrc runs it instead
# with the user's ZDOTDIR, at the same point (before the user's .zshrc).
if [[ -z $skip_global_compinit && -r /etc/zsh/zshrc && "$(</etc/zsh/zshrc)" == *skip_global_compinit* ]]; then
  skip_global_compinit=1
  TABWATCH_COMPINIT=1
fi
