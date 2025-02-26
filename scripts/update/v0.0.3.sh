#!/bin/bash

# add missing packages
pacman -S --noconfirm fakeroot pacman-contrib docker
systemctl start docker.service
systemctl enable docker.service

# netctl - really needed?
pacman -S --noconfirm netctl


# enable ntp
pacman -S --noconfirm ntp
systemctl enable ntpd.service
systemctl start ntpd.service
systemctl enable ntpdate.service

# change default qemu user to root
# (otherwise permission denied if accessing a file)
echo "user = \"root\"" >> /etc/libvirt/qemu.conf
echo "group = \"root\"" >> /etc/libvirt/qemu.conf
systemctl restart libvirtd


echo "0.0.3" > /etc/hyparvisor/version
/opt/hyparvisor/update.sh
