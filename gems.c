#include <stdio.h>
#include <string.h>
#include <ctype.h>

int main() {
    int n;
    char s[105], t[105];
    scanf("%d", &n);
    while (n--) {
        int freq[26] = {0};
        scanf("%s", s);
        scanf("%s", t);
        for (int i = 0; s[i]; i++)
            freq[tolower(s[i]) - 'a']++;
        for (int i = 0; t[i]; i++)
            freq[tolower(t[i]) - 'a']--;
        for (int i = 0; i < 26; i++) {
            if (freq[i] == 1) {
                printf("%c\n", 'a' + i);
                break;
            }
        }
    }
    return 0;
}
