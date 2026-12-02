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
